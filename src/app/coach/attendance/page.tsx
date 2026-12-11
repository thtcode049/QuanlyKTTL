"use client";

import React, { useState, useEffect, Suspense, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  CheckSquare,
  Calendar,
  BookOpen,
  Users,
  Check,
  X,
  Save,
  Clock,
  Sparkles,
  Award,
  ChevronDown,
  AlertCircle,
  History,
  RotateCcw,
  Plus,
  UserPlus,
  Edit2,
  Trash2,
  Search,
  UserCheck,
  DollarSign,
  Phone,
  User,
  GraduationCap,
  Receipt,
  Utensils,
  Tag,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Gift,
  ArrowRight,
} from "lucide-react";
import {
  dataStore,
  AttendanceSessionData,
  ClassroomData,
  StudentData,
  getCoachClasses,
  getCoachStudents,
  STANDARD_BOOKS,
  DEFAULT_LUNCH_FEE,
  BookItem,
  parseRecordBooks,
  serializeBooksToRecord,
  isTrialRecord,
  isMakeupRecord,
  hasUsedFreeTrial,
  TRIAL_NOTE_TAG,
  MAKEUP_NOTE_TAG,
  matchesMonthYear,
  generateNextStudentCode,
  findDuplicateStudentByNameAndPhone,
} from "@/lib/data-store";
import {
  formatLocalDate,
  getSmartSessionDate,
  getTodayScheduleStatus,
  getMonthlyClassDates,
  pickSmartClass,
  SmartClassReason,
} from "@/lib/schedule";
import { getStudentAvatarUrl } from "@/lib/chess-avatars";
import confetti from "canvas-confetti";

function AttendanceContent() {
  const searchParams = useSearchParams();

  const [currentCoachId, setCurrentCoachId] = useState<string>("");
  const [currentCoachEmail, setCurrentCoachEmail] = useState<string>("");
  const [classes, setClasses] = useState<ClassroomData[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [autoClassReason, setAutoClassReason] = useState<SmartClassReason | null>(null);
  const [sessionDate, setSessionDate] = useState<string>(() => formatLocalDate(new Date()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [topic, setTopic] = useState<string>("");
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [dataRefreshTrigger, setDataRefreshTrigger] = useState<number>(0);
  const [syncVersion, setSyncVersion] = useState<number>(0);

  const hasUserSelectedClassRef = useRef<boolean>(false);
  const hasUserSelectedDateRef = useRef<boolean>(false);

  // Danh sách ID học viên học bù, học thử và học viên cũ (từng học bình thường ở buổi cũ rồi mới rời lớp)
  const [makeupStudentIds, setMakeupStudentIds] = useState<string[]>([]);
  const [trialStudentIds, setTrialStudentIds] = useState<string[]>([]);
  const [formerStudentIds, setFormerStudentIds] = useState<string[]>([]);

  // Modal State: Thêm học viên / Học bù / Học thử
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addTab, setAddTab] = useState<"MAKEUP" | "TRIAL" | "OFFICIAL">("TRIAL");
  const [addMode, setAddMode] = useState<"SELECT" | "CREATE">("SELECT");
  const [studentSearchKeyword, setStudentSearchKeyword] = useState("");
  const [newStudentForm, setNewStudentForm] = useState({
    fullName: "",
    birthYear: 2018,
    parentName: "",
    parentPhone: "",
    customFee: "",
    notes: "",
  });

  // Modal State: Sửa học viên trực tiếp
  const [editingStudent, setEditingStudent] = useState<StudentData | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    fullName: "",
    birthYear: 2018,
    parentName: "",
    parentPhone: "",
    customFee: "",
    notes: "",
  });

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  // Tải lớp học của riêng HLV hiện tại (cách ly hoàn toàn, không lẫn lớp của HLV khác)
  useEffect(() => {
    let coachId = "";
    let coachEmail = "";
    const stored = localStorage.getItem("kttll_user");
    if (stored) {
      try {
        const u = JSON.parse(stored);
        if (u.id) coachId = u.id;
        if (u.email) coachEmail = u.email;
      } catch (e) {}
    }
    setCurrentCoachId(coachId);
    setCurrentCoachEmail(coachEmail);

    const updateDisplay = () => {
      // Ở giao diện điểm danh của HLV, chỉ hiển thị lớp của chính HLV phụ trách
      const myClasses = getCoachClasses(coachId, coachEmail);
      setClasses(myClasses);

      const paramClassId = searchParams.get("classId");
      let targetClass: ClassroomData | undefined;
      let reason: SmartClassReason | null = null;

      if (paramClassId && myClasses.some((c) => c.id === paramClassId)) {
        targetClass = myClasses.find((c) => c.id === paramClassId);
      } else {
        const smart = pickSmartClass(myClasses);
        targetClass = smart.targetClass;
        reason = smart.reason;
      }

      if (targetClass) {
        if (paramClassId && myClasses.some((c) => c.id === paramClassId)) {
          setSelectedClassId(targetClass.id);
          setAutoClassReason(null);
          if (!hasUserSelectedDateRef.current) {
            const smartDate = getSmartSessionDate(targetClass.schedule);
            setSessionDate(smartDate);
            setSelectedMonth(smartDate.slice(0, 7));
          }
        } else if (!hasUserSelectedClassRef.current) {
          setSelectedClassId(targetClass.id);
          setAutoClassReason(reason);
          if (!hasUserSelectedDateRef.current) {
            const smartDate = getSmartSessionDate(targetClass.schedule);
            setSessionDate(smartDate);
            setSelectedMonth(smartDate.slice(0, 7));
          }
        }
      }
    };

    updateDisplay();
    dataStore.syncWithDatabase().then(() => {
      updateDisplay();
      setDataRefreshTrigger((prev) => prev + 1);
      setSyncVersion((prev) => prev + 1);
    });
  }, [searchParams]);

  // Lớp đang chọn
  const selectedClass = classes.find((c) => c.id === selectedClassId) || classes[0];

  // Danh sách học viên chính thức hiện tại của lớp
  const classStudents = useMemo(() => {
    if (!selectedClass) return [];
    return dataStore.students.filter((s) => s.status !== "DELETED" && s.classIds.includes(selectedClass.id));
  }, [selectedClass, dataRefreshTrigger]);

  // Danh sách học viên từng học chính thức ở buổi học cũ này nhưng sau đó đã nghỉ / xóa khỏi lớp (KHÔNG gắn nhãn Học bù)
  const formerStudents = useMemo(() => {
    return dataStore.students.filter(
      (s) => formerStudentIds.includes(s.id) && !classStudents.some((cs) => cs.id === s.id)
    );
  }, [formerStudentIds, classStudents, dataRefreshTrigger]);

  // Danh sách học viên học bù thực sự trong buổi này (được gắn nhãn [Học bù] hoặc thêm từ tab Học bù)
  const makeupStudents = useMemo(() => {
    return dataStore.students.filter(
      (s) => makeupStudentIds.includes(s.id) && !classStudents.some((cs) => cs.id === s.id)
    );
  }, [makeupStudentIds, classStudents, dataRefreshTrigger]);

  // Danh sách học viên học thử trong buổi này (chưa thuộc danh sách chính thức)
  const trialStudents = useMemo(() => {
    return dataStore.students.filter(
      (s) => trialStudentIds.includes(s.id) && !classStudents.some((cs) => cs.id === s.id)
    );
  }, [trialStudentIds, classStudents, dataRefreshTrigger]);

  // Toàn bộ học sinh tham gia buổi học này (chính thức + học viên cũ ở buổi đã lưu + học bù + học thử)
  const sessionStudents = useMemo(() => {
    const seen = new Set<string>();
    return [...classStudents, ...formerStudents, ...makeupStudents, ...trialStudents].filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, [classStudents, formerStudents, makeupStudents, trialStudents]);

  // State điểm danh hiện tại: studentId -> { status, note, hasBook, books, hasLunch, lunchFee, hasOther, otherFeeTitle, otherFeePrice, surchargeOpen }
  const [records, setRecords] = useState<
    Record<
      string,
      {
        status: "PRESENT" | "ABSENT";
        note: string;
        hasBook: boolean;
        books: BookItem[];
        hasLunch: boolean;
        lunchFee: number;
        hasOther: boolean;
        otherFeeTitle: string;
        otherFeePrice: number;
        surchargeOpen?: boolean;
        notInOriginalSession?: boolean;
        joinedLaterDate?: string;
      }
    >
  >({});

  // Khởi tạo trạng thái điểm danh khi đổi lớp hoặc đổi ngày buổi học
  useEffect(() => {
    if (!selectedClass) return;

    // Kiểm tra xem đã có buổi học nào vào ngày này chưa
    const existingSession = dataStore.sessions.find(
      (s) => s.classId === selectedClass.id && s.date === sessionDate
    );

    // Xác định học viên học thử, học bù thực sự và học viên cũ (từng học bình thường ở buổi cũ rồi mới rời lớp)
    const initialMakeupIds: string[] = [];
    const initialTrialIds: string[] = [];
    const initialFormerIds: string[] = [];
    if (existingSession) {
      existingSession.records.forEach((rec) => {
        if (isTrialRecord(rec)) {
          if (!initialTrialIds.includes(rec.studentId)) {
            initialTrialIds.push(rec.studentId);
          }
        } else if (!classStudents.some((cs) => cs.id === rec.studentId)) {
          if (isMakeupRecord(rec)) {
            if (!initialMakeupIds.includes(rec.studentId)) {
              initialMakeupIds.push(rec.studentId);
            }
          } else {
            // Học viên từng học chính thức tại thời điểm buổi học cũ này, sau đó đã rời/xóa khỏi lớp
            if (!initialFormerIds.includes(rec.studentId)) {
              initialFormerIds.push(rec.studentId);
            }
          }
        }
      });
    }
    setMakeupStudentIds(initialMakeupIds);
    setTrialStudentIds(initialTrialIds);
    setFormerStudentIds(initialFormerIds);

    const extraIds = Array.from(new Set([...initialFormerIds, ...initialMakeupIds, ...initialTrialIds]));
    const extraStds = dataStore.students.filter(
      (s) => extraIds.includes(s.id) && !classStudents.some((cs) => cs.id === s.id)
    );
    const allStds = [...classStudents, ...extraStds];

    const initial: Record<
      string,
      {
        status: "PRESENT" | "ABSENT";
        note: string;
        hasBook: boolean;
        books: BookItem[];
        hasLunch: boolean;
        lunchFee: number;
        hasOther: boolean;
        otherFeeTitle: string;
        otherFeePrice: number;
        surchargeOpen?: boolean;
        notInOriginalSession?: boolean;
        joinedLaterDate?: string;
      }
    > = {};

    if (existingSession) {
      setTopic(existingSession.topic || "");
      allStds.forEach((std) => {
        const r = existingSession.records.find((rec) => rec.studentId === std.id);
        const isTrial = initialTrialIds.includes(std.id);
        const isMakeup = !isTrial && initialMakeupIds.includes(std.id);
        const isFormer = !isTrial && !isMakeup && initialFormerIds.includes(std.id);
        const notInOriginalSession = !r && !isMakeup && !isTrial && !isFormer;
        const parsedBooks = parseRecordBooks(r);
        const hasBook = parsedBooks.length > 0;
        const hasLunch = !!(r?.lunchFee && r.lunchFee > 0);
        const hasOther = !!(r?.otherFeePrice && r.otherFeePrice > 0);

        initial[std.id] = {
          status: r ? r.status : "ABSENT",
          note: r?.coachNote || (isTrial ? TRIAL_NOTE_TAG : isMakeup ? MAKEUP_NOTE_TAG : ""),
          hasBook,
          books: hasBook ? parsedBooks : [{ title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price }],
          hasLunch,
          lunchFee: r?.lunchFee || DEFAULT_LUNCH_FEE,
          hasOther,
          otherFeeTitle: r?.otherFeeTitle || "",
          otherFeePrice: r?.otherFeePrice || 0,
          surchargeOpen: hasBook || hasLunch || hasOther,
          notInOriginalSession,
        };
      });
    } else {
      setTopic("");
      allStds.forEach((std) => {
        const isTrial = initialTrialIds.includes(std.id);
        const isMakeup = !isTrial && initialMakeupIds.includes(std.id);
        const joinedDate = std.classJoinedDates?.[selectedClass.id];
        const isBeforeJoinDate = Boolean(!isMakeup && !isTrial && joinedDate && sessionDate < joinedDate);
        initial[std.id] = {
          status: isBeforeJoinDate ? "ABSENT" : "PRESENT",
          note: isTrial ? TRIAL_NOTE_TAG : isMakeup ? MAKEUP_NOTE_TAG : "",
          hasBook: false,
          books: [{ title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price }],
          hasLunch: false,
          lunchFee: DEFAULT_LUNCH_FEE,
          hasOther: false,
          otherFeeTitle: "",
          otherFeePrice: 0,
          surchargeOpen: false,
          joinedLaterDate: isBeforeJoinDate ? joinedDate : undefined,
        };
      });
    }

    setRecords(initial);
  }, [selectedClassId, sessionDate, selectedClass?.id, syncVersion]);

  const getDefaultRecord = (studentId: string) => {
    const isTrial = trialStudentIds.includes(studentId);
    const isMakeup = !isTrial && makeupStudentIds.includes(studentId);
    return {
      status: "PRESENT" as const,
      note: isTrial ? TRIAL_NOTE_TAG : isMakeup ? MAKEUP_NOTE_TAG : "",
      hasBook: false,
      books: [{ title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price }],
      hasLunch: false,
      lunchFee: DEFAULT_LUNCH_FEE,
      hasOther: false,
      otherFeeTitle: "",
      otherFeePrice: 0,
      surchargeOpen: false,
    };
  };

  // Toggle 1 chạm: PRESENT <-> ABSENT
  const toggleStatus = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const nextStatus = current.status === "PRESENT" ? "ABSENT" : "PRESENT";
      return {
        ...prev,
        [studentId]: {
          ...current,
          status: nextStatus,
        },
      };
    });
  };

  const handleNoteChange = (studentId: string, note: string) => {
    setRecords((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || getDefaultRecord(studentId)),
        note,
      },
    }));
  };

  const handleSurchargeOpenToggle = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      return {
        ...prev,
        [studentId]: {
          ...current,
          surchargeOpen: !current.surchargeOpen,
        },
      };
    });
  };

  const handleBookToggle = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const nextHasBook = !current.hasBook;
      return {
        ...prev,
        [studentId]: {
          ...current,
          hasBook: nextHasBook,
          books:
            nextHasBook && (!current.books || current.books.length === 0)
              ? [{ title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price }]
              : current.books,
        },
      };
    });
  };

  const handleAddBook = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const nextBooks = [
        ...(current.books || []),
        { title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price },
      ];
      return {
        ...prev,
        [studentId]: {
          ...current,
          hasBook: true,
          books: nextBooks,
        },
      };
    });
  };

  const handleRemoveBook = (studentId: string, index: number) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const nextBooks = (current.books || []).filter((_, i) => i !== index);
      return {
        ...prev,
        [studentId]: {
          ...current,
          hasBook: nextBooks.length > 0,
          books:
            nextBooks.length > 0
              ? nextBooks
              : [{ title: STANDARD_BOOKS[0].title, price: STANDARD_BOOKS[0].price }],
        },
      };
    });
  };

  const handleBookTitleChange = (studentId: string, index: number, bookTitle: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const matched = STANDARD_BOOKS.find((b) => b.title.toLowerCase() === bookTitle.toLowerCase());
      const nextBooks = (current.books || []).map((b, i) =>
        i === index ? { title: bookTitle, price: matched ? matched.price : b.price } : b
      );
      return {
        ...prev,
        [studentId]: {
          ...current,
          books: nextBooks,
        },
      };
    });
  };

  const handleBookPriceChange = (studentId: string, index: number, bookPrice: number) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      const nextBooks = (current.books || []).map((b, i) =>
        i === index ? { ...b, price: bookPrice } : b
      );
      return {
        ...prev,
        [studentId]: {
          ...current,
          books: nextBooks,
        },
      };
    });
  };

  const handleLunchToggle = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      return {
        ...prev,
        [studentId]: {
          ...current,
          hasLunch: !current.hasLunch,
          lunchFee: current.lunchFee || DEFAULT_LUNCH_FEE,
        },
      };
    });
  };

  const handleLunchFeeChange = (studentId: string, lunchFee: number) => {
    setRecords((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || getDefaultRecord(studentId)),
        lunchFee,
      },
    }));
  };

  const handleOtherToggle = (studentId: string) => {
    setRecords((prev) => {
      const current = prev[studentId] || getDefaultRecord(studentId);
      return {
        ...prev,
        [studentId]: {
          ...current,
          hasOther: !current.hasOther,
        },
      };
    });
  };

  const handleOtherTitleChange = (studentId: string, otherFeeTitle: string) => {
    setRecords((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || getDefaultRecord(studentId)),
        otherFeeTitle,
      },
    }));
  };

  const handleOtherPriceChange = (studentId: string, otherFeePrice: number) => {
    setRecords((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || getDefaultRecord(studentId)),
        otherFeePrice,
      },
    }));
  };

  const setAllPresent = () => {
    setRecords((prev) => {
      const updated = { ...prev };
      sessionStudents.forEach((std) => {
        const current = prev[std.id] || getDefaultRecord(std.id);
        updated[std.id] = {
          ...current,
          status: "PRESENT",
        };
      });
      return updated;
    });
    showToast(`Đã chuyển toàn bộ ${sessionStudents.length} học viên sang trạng thái [Có mặt]!`);
  };

  const setAllAbsent = () => {
    setRecords((prev) => {
      const updated = { ...prev };
      sessionStudents.forEach((std) => {
        const current = prev[std.id] || getDefaultRecord(std.id);
        updated[std.id] = {
          ...current,
          status: "ABSENT",
        };
      });
      return updated;
    });
    showToast(`Đã chuyển toàn bộ ${sessionStudents.length} học viên sang trạng thái [Vắng mặt]!`);
  };

  const isAllPresent =
    sessionStudents.length > 0 &&
    sessionStudents.every((std) => records[std.id]?.status === "PRESENT");

  const toggleAllAttendance = () => {
    if (isAllPresent) {
      setAllAbsent();
    } else {
      setAllPresent();
    }
  };

  // Lưu buổi học vào hệ thống và Supabase
  const handleSaveAttendance = () => {
    if (!selectedClass) return;

    const sessionRecords = sessionStudents
      .filter((std) => {
        const current = records[std.id];
        if (!current) return false;
        // Nếu học viên mới vào lớp sau buổi học cũ và vẫn ở trạng thái mặc định Nghỉ + không có phụ phí/ghi chú -> không ghi thừa
        if (
          current.notInOriginalSession &&
          current.status === "ABSENT" &&
          !current.hasBook &&
          !current.hasLunch &&
          !current.hasOther &&
          !(current.note || "").trim()
        ) {
          return false;
        }
        return true;
      })
      .map((std) => {
        const current = records[std.id];
        const finalStatus: "PRESENT" | "ABSENT" =
          current?.status === "ABSENT" ? "ABSENT" : "PRESENT";

        const isTrial = trialStudentIds.includes(std.id);
        const isMakeup = !isTrial && makeupStudentIds.includes(std.id);
        let note = current?.note || "";
        if (isTrial && !note.toLowerCase().includes("[học thử]")) {
          note = note ? `${TRIAL_NOTE_TAG} ${note}` : TRIAL_NOTE_TAG;
        } else if (isMakeup && !note.toLowerCase().includes("[học bù]")) {
          note = note ? `${MAKEUP_NOTE_TAG} ${note}` : MAKEUP_NOTE_TAG;
        }

        const serializedBooks = current?.hasBook
          ? serializeBooksToRecord(current.books || [])
          : { bookTitle: undefined, bookPrice: undefined };

        return {
          id: `rec-${Date.now()}-${std.id}`,
          sessionId: `sess-${selectedClass.id}-${sessionDate}`,
          studentId: std.id,
          status: finalStatus,
          isTrial,
          coachNote: note,
          bookTitle: serializedBooks.bookTitle,
          bookPrice: serializedBooks.bookPrice,
          lunchFee: current?.hasLunch ? (Number(current?.lunchFee) || 0) : undefined,
          otherFeeTitle: current?.hasOther ? (current?.otherFeeTitle || "Phụ phí khác") : undefined,
          otherFeePrice: current?.hasOther ? (Number(current?.otherFeePrice) || 0) : undefined,
        };
      });

    const existingIndex = dataStore.sessions.findIndex(
      (s) => s.classId === selectedClass.id && s.date === sessionDate
    );

    const cleanTopic = topic.trim();
    const newSession: AttendanceSessionData = {
      id: `sess-${selectedClass.id}-${sessionDate}`,
      classId: selectedClass.id,
      date: sessionDate,
      topic: cleanTopic,
      records: sessionRecords,
    };

    if (existingIndex >= 0) {
      dataStore.sessions[existingIndex] = newSession;
    } else {
      dataStore.sessions.push(newSession);
    }

    // Tự động tính toán lại toàn bộ học phí (miễn phí buổi học thử, tính phí học bù & chính thức)
    const dateObj = new Date(sessionDate);
    dataStore.recalculateAllInvoices(dateObj.getMonth() + 1, dateObj.getFullYear());
    dataStore.saveToLocalStorage();

    // Đồng bộ lên Supabase Database
    try {
      fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId: selectedClass.id,
          date: sessionDate,
          topic: cleanTopic,
          records: sessionRecords,
        }),
      }).catch((err) => console.warn("Lỗi lưu điểm danh lên máy chủ Supabase:", err));
    } catch (e) {}

    setSaveSuccess(true);
    showToast(`Đã lưu điểm danh buổi học ngày ${sessionDate} thành công!`);
    confetti({
      particleCount: 50,
      spread: 50,
      origin: { y: 0.7 },
      colors: ["#00B18A", "#E67E22"],
    });

    setTimeout(() => setSaveSuccess(false), 3000);
  };

  // -------------------------------------------------------------
  // XỬ LÝ THÊM HỌC VIÊN TRỰC TIẾP (HỌC BÙ, HỌC THỬ HOẶC CHÍNH THỨC)
  // -------------------------------------------------------------
  const handleAddExistingStudent = async (student: StudentData) => {
    if (!selectedClass) return;

    if (addTab === "MAKEUP") {
      // Thêm học bù: CHỈ tham gia buổi này, KHÔNG thêm vào danh sách lớp
      setTrialStudentIds((prev) => prev.filter((id) => id !== student.id));
      if (!makeupStudentIds.includes(student.id)) {
        setMakeupStudentIds((prev) => [...prev, student.id]);
      }
      setRecords((prev) => ({
        ...prev,
        [student.id]: {
          ...getDefaultRecord(student.id),
          status: "PRESENT",
          note: "[Học bù]",
        },
      }));
      setIsAddModalOpen(false);
      showToast(`Đã thêm học viên "${student.fullName}" vào buổi học này với tư cách HỌC BÙ!`);
    } else if (addTab === "TRIAL") {
      // Thêm học thử: CHỈ tham gia buổi này (miễn phí), KHÔNG thêm vào danh sách chính thức của lớp
      setMakeupStudentIds((prev) => prev.filter((id) => id !== student.id));
      if (!trialStudentIds.includes(student.id)) {
        setTrialStudentIds((prev) => [...prev, student.id]);
      }
      setRecords((prev) => ({
        ...prev,
        [student.id]: {
          ...getDefaultRecord(student.id),
          status: "PRESENT",
          note: TRIAL_NOTE_TAG,
        },
      }));
      setIsAddModalOpen(false);
      showToast(`Đã thêm "${student.fullName}" vào buổi học với tư cách HỌC THỬ (miễn phí)!`);
    } else {
      // Thêm chính thức vào lớp
      setMakeupStudentIds((prev) => prev.filter((id) => id !== student.id));
      setTrialStudentIds((prev) => prev.filter((id) => id !== student.id));
      const updatedClassIds = Array.from(new Set([...student.classIds, selectedClass.id]));
      student.classIds = updatedClassIds;
      const statusUpdate = student.status === "TRIAL" ? { status: "ACTIVE" as const } : {};
      if (student.status === "TRIAL") {
        student.status = "ACTIVE";
      }
      await dataStore.updateStudent(student.id, { classIds: updatedClassIds, ...statusUpdate });
      setRecords((prev) => ({
        ...prev,
        [student.id]: {
          ...getDefaultRecord(student.id),
          status: "PRESENT",
          note: "",
        },
      }));
      setDataRefreshTrigger((prev) => prev + 1);
      setIsAddModalOpen(false);
      showToast(`Đã thêm học viên "${student.fullName}" vào danh sách chính thức của lớp!`);
    }
  };

  // Chuyển nhanh học viên học thử sang chính thức (buổi hiện tại vẫn giữ học thử miễn phí, tính phí từ buổi sau)
  const handleConvertTrialToOfficial = async (student: StudentData) => {
    if (!selectedClass) return;
    if (
      !window.confirm(
        `Chuyển "${student.fullName}" thành học viên CHÍNH THỨC của lớp "${selectedClass.name}"?\n(Buổi học thử hôm nay vẫn miễn phí; hệ thống sẽ tính phí từ buổi học sau.)`
      )
    ) {
      return;
    }

    const updatedClassIds = Array.from(new Set([...student.classIds, selectedClass.id]));
    student.classIds = updatedClassIds;
    if (student.status === "TRIAL") {
      student.status = "ACTIVE";
    }
    await dataStore.updateStudent(student.id, {
      classIds: updatedClassIds,
      ...(student.status === "ACTIVE" ? { status: "ACTIVE" } : {}),
    });
    setDataRefreshTrigger((prev) => prev + 1);
    showToast(`Đã chuyển "${student.fullName}" vào lớp chính thức (bắt đầu tính phí từ buổi sau)!`);
  };

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass) return;
    if (!newStudentForm.fullName.trim()) {
      alert("Vui lòng điền Họ tên học sinh!");
      return;
    }

    const birthYear = Number(newStudentForm.birthYear) || 2018;
    const customFee = newStudentForm.customFee.trim() ? parseFloat(newStudentForm.customFee) : undefined;

    // Chống tạo trùng mã HS khi cùng Tên + SĐT thật đã tồn tại trong danh sách học viên của chính HLV này
    const myCoachStudents = getCoachStudents(currentCoachId, currentCoachEmail);
    const existingDuplicate = findDuplicateStudentByNameAndPhone(
      myCoachStudents,
      newStudentForm.fullName,
      newStudentForm.parentPhone
    );

    if (existingDuplicate) {
      await handleAddExistingStudent(existingDuplicate);
      setNewStudentForm({
        fullName: "",
        birthYear: 2018,
        parentName: "",
        parentPhone: "",
        customFee: "",
        notes: "",
      });
      showToast(
        `Học viên "${existingDuplicate.fullName}" (${existingDuplicate.code}) đã tồn tại cùng Tên & SĐT — đã tự động dùng lại hồ sơ có sẵn!`
      );
      return;
    }

    const generatedCode = generateNextStudentCode(dataStore.students.map((s) => s.code));

    if (addTab === "MAKEUP") {
      // Tạo học sinh mới và CHỈ gán vào buổi học bù này (không đưa vào classIds của lớp)
      const newStudent: StudentData = {
        id: `std-${Date.now()}`,
        code: generatedCode,
        fullName: newStudentForm.fullName.trim(),
        birthYear,
        parentName: newStudentForm.parentName.trim() || "Phụ huynh",
        parentPhone: newStudentForm.parentPhone.trim(),
        currentLevel: selectedClass.level,
        notes: newStudentForm.notes.trim() ? `[Học bù] ${newStudentForm.notes.trim()}` : "[Học bù]",
        classIds: [], // Không thêm classId của lớp này!
        customFeePerSession: customFee,
        status: "ACTIVE",
        createdByCoachId: currentCoachId || undefined,
      };

      const created = await dataStore.addStudent(newStudent);
      const createdId = created.id;
      setMakeupStudentIds((prev) => [...prev, createdId]);
      setRecords((prev) => ({
        ...prev,
        [createdId]: {
          ...getDefaultRecord(createdId),
          status: "PRESENT",
          note: "[Học bù]",
        },
      }));

      setIsAddModalOpen(false);
      setNewStudentForm({
        fullName: "",
        birthYear: 2018,
        parentName: "",
        parentPhone: "",
        customFee: "",
        notes: "",
      });
      showToast(`Đã tạo học viên "${created.fullName}" và thêm vào buổi học này (Học bù)!`);
    } else if (addTab === "TRIAL") {
      // Tạo học sinh học thử mới: chưa đưa vào classIds chính thức của lớp, đánh dấu status = TRIAL
      const newStudent: StudentData = {
        id: `std-${Date.now()}`,
        code: generatedCode,
        fullName: newStudentForm.fullName.trim(),
        birthYear,
        parentName: newStudentForm.parentName.trim() || "Phụ huynh",
        parentPhone: newStudentForm.parentPhone.trim(),
        currentLevel: selectedClass.level,
        notes: newStudentForm.notes.trim() ? `${TRIAL_NOTE_TAG} ${newStudentForm.notes.trim()}` : TRIAL_NOTE_TAG,
        classIds: [],
        customFeePerSession: customFee,
        status: "TRIAL",
        createdByCoachId: currentCoachId || undefined,
      };

      const created = await dataStore.addStudent(newStudent);
      const createdId = created.id;
      setTrialStudentIds((prev) => [...prev, createdId]);
      setRecords((prev) => ({
        ...prev,
        [createdId]: {
          ...getDefaultRecord(createdId),
          status: "PRESENT",
          note: TRIAL_NOTE_TAG,
        },
      }));

      setIsAddModalOpen(false);
      setNewStudentForm({
        fullName: "",
        birthYear: 2018,
        parentName: "",
        parentPhone: "",
        customFee: "",
        notes: "",
      });
      showToast(`Đã tạo học viên học thử "${created.fullName}" (Miễn phí buổi đầu)!`);
    } else {
      // Tạo học sinh mới và thêm CHÍNH THỨC vào lớp
      const newStudent: StudentData = {
        id: `std-${Date.now()}`,
        code: generatedCode,
        fullName: newStudentForm.fullName.trim(),
        birthYear,
        parentName: newStudentForm.parentName.trim() || "Phụ huynh",
        parentPhone: newStudentForm.parentPhone.trim(),
        currentLevel: selectedClass.level,
        notes: newStudentForm.notes.trim(),
        classIds: [selectedClass.id],
        customFeePerSession: customFee,
        status: "ACTIVE",
        createdByCoachId: currentCoachId || undefined,
      };

      const created = await dataStore.addStudent(newStudent);
      const createdId = created.id;
      setRecords((prev) => ({
        ...prev,
        [createdId]: {
          ...getDefaultRecord(createdId),
          status: "PRESENT",
          note: "",
        },
      }));
      setDataRefreshTrigger((prev) => prev + 1);

      setIsAddModalOpen(false);
      setNewStudentForm({
        fullName: "",
        birthYear: 2018,
        parentName: "",
        parentPhone: "",
        customFee: "",
        notes: "",
      });
      showToast(`Đã tạo học viên mới "${created.fullName}" và thêm vào lớp!`);
    }
  };

  // -------------------------------------------------------------
  // XỬ LÝ SỬA HỌC VIÊN TRỰC TIẾP
  // -------------------------------------------------------------
  const openEditModal = (student: StudentData) => {
    setEditingStudent(student);
    setEditForm({
      fullName: student.fullName,
      birthYear: student.birthYear || 2018,
      parentName: student.parentName || "",
      parentPhone: student.parentPhone || "",
      customFee: student.customFeePerSession ? String(student.customFeePerSession) : "",
      notes: student.notes || "",
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    if (!editForm.fullName.trim()) {
      alert("Họ tên học viên không được để trống!");
      return;
    }

    const birthYear = Number(editForm.birthYear) || 2018;
    const customFee = editForm.customFee.trim() ? parseFloat(editForm.customFee) : undefined;

    await dataStore.updateStudent(editingStudent.id, {
      fullName: editForm.fullName.trim(),
      birthYear,
      parentName: editForm.parentName.trim(),
      parentPhone: editForm.parentPhone.trim(),
      customFeePerSession: customFee,
      notes: editForm.notes.trim(),
    });

    setDataRefreshTrigger((prev) => prev + 1);
    setIsEditModalOpen(false);
    setEditingStudent(null);
    showToast(`Đã cập nhật thông tin học viên "${editForm.fullName}"!`);
  };

  // -------------------------------------------------------------
  // XỬ LÝ XÓA HỌC VIÊN TRỰC TIẾP
  // -------------------------------------------------------------
  const handleDeleteStudent = async (student: StudentData) => {
    const isTrial = trialStudentIds.includes(student.id) && !classStudents.some((cs) => cs.id === student.id);
    const isMakeup = !isTrial && makeupStudentIds.includes(student.id);
    const isFormer = !isTrial && !isMakeup && formerStudentIds.includes(student.id);

    if (isTrial) {
      // Học sinh học thử: Chỉ cần xóa khỏi buổi học hiện tại
      if (window.confirm(`Xóa học viên học thử "${student.fullName}" khỏi buổi học ngày ${sessionDate}?`)) {
        setTrialStudentIds((prev) => prev.filter((id) => id !== student.id));
        setRecords((prev) => {
          const next = { ...prev };
          delete next[student.id];
          return next;
        });
        showToast(`Đã xóa học viên học thử "${student.fullName}" khỏi buổi học này!`);
      }
    } else if (isMakeup) {
      // Học sinh học bù: Chỉ cần xóa khỏi buổi học hiện tại
      if (window.confirm(`Xóa học sinh học bù "${student.fullName}" khỏi buổi học ngày ${sessionDate}?`)) {
        setMakeupStudentIds((prev) => prev.filter((id) => id !== student.id));
        setRecords((prev) => {
          const next = { ...prev };
          delete next[student.id];
          return next;
        });
        showToast(`Đã xóa học sinh học bù "${student.fullName}" khỏi buổi học này!`);
      }
    } else if (isFormer) {
      // Học viên đã rời lớp xuất hiện trong buổi học cũ: Chỉ xóa bản ghi khỏi buổi học này (bấm Lưu để cập nhật)
      if (window.confirm(`Xóa bản ghi điểm danh của "${student.fullName}" khỏi buổi học ngày ${sessionDate}?`)) {
        setFormerStudentIds((prev) => prev.filter((id) => id !== student.id));
        setRecords((prev) => {
          const next = { ...prev };
          delete next[student.id];
          return next;
        });
        showToast(`Đã xóa "${student.fullName}" khỏi buổi học này. Bấm "Lưu Điểm Danh" để cập nhật!`);
      }
    } else {
      // Học sinh chính thức: Xóa khỏi danh sách lớp
      if (
        window.confirm(
          `Bạn có chắc chắn muốn xóa học viên "${student.fullName}" khỏi lớp "${selectedClass?.name}" không?\n(Lịch sử điểm danh các buổi cũ vẫn được giữ nguyên, các buổi sau sẽ không hiện tên em này nữa.)`
        )
      ) {
        if (selectedClass) {
          await dataStore.deleteStudent(student.id, selectedClass.id);
        }
        setFormerStudentIds((prev) => prev.filter((id) => id !== student.id));
        setRecords((prev) => {
          const next = { ...prev };
          delete next[student.id];
          return next;
        });
        setDataRefreshTrigger((prev) => prev + 1);
        showToast(`Đã xóa học viên "${student.fullName}" khỏi lớp!`);
      }
    }
  };

  // Danh sách học sinh có sẵn của CHÍNH HLV này (cách ly hoàn toàn học viên của HLV khác)
  const candidateStudents = useMemo(() => {
    const myStudents = getCoachStudents(currentCoachId, currentCoachEmail);
    return myStudents
      .filter((s) => s.status !== "DELETED" && !sessionStudents.some((cur) => cur.id === s.id))
      .filter((s) => {
        if (!studentSearchKeyword.trim()) return true;
        const kw = studentSearchKeyword.toLowerCase();
        return (
          s.fullName.toLowerCase().includes(kw) ||
          s.parentPhone.includes(kw) ||
          (s.code && s.code.toLowerCase().includes(kw))
        );
      });
  }, [currentCoachId, currentCoachEmail, sessionStudents, studentSearchKeyword, dataRefreshTrigger]);

  // Thống kê nhanh buổi học
  const presentCount = sessionStudents.filter(
    (std) => records[std.id]?.status === "PRESENT"
  ).length;
  const absentCount = sessionStudents.length - presentCount;

  // Thống kê phát sách và phụ phí trong buổi học
  const totalBooksInSession = sessionStudents.reduce(
    (sum, std) => sum + (records[std.id]?.hasBook ? (records[std.id]?.books?.length || 0) : 0),
    0
  );
  const totalBookPriceInSession = sessionStudents.reduce(
    (sum, std) =>
      sum +
      (records[std.id]?.hasBook
        ? (records[std.id]?.books || []).reduce((bSum, b) => bSum + (Number(b.price) || 0), 0)
        : 0),
    0
  );
  const totalLunchInSession = sessionStudents.filter((std) => records[std.id]?.hasLunch).length;
  const totalLunchFeeInSession = sessionStudents.reduce(
    (sum, std) => sum + (records[std.id]?.hasLunch ? Number(records[std.id]?.lunchFee) || 0 : 0),
    0
  );
  const totalOtherFeeInSession = sessionStudents.reduce(
    (sum, std) => sum + (records[std.id]?.hasOther ? Number(records[std.id]?.otherFeePrice) || 0 : 0),
    0
  );
  const coachBookCommissionInSession = Math.round(totalBookPriceInSession * 0.3);

  // Lịch sử các buổi học của lớp này theo tháng của ngày đang chọn điểm danh
  const historyYearMonth = sessionDate && sessionDate.length >= 7 ? sessionDate.slice(0, 7) : selectedMonth;
  const [historyYear, historyMonth] = historyYearMonth.split("-").map(Number);

  const pastSessions = dataStore.sessions
    .filter((s) => s.classId === selectedClass?.id && matchesMonthYear(s.date, historyMonth, historyYear))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const handleSelectClass = (classId: string) => {
    hasUserSelectedClassRef.current = true;
    hasUserSelectedDateRef.current = false;
    setAutoClassReason(null);
    setSelectedClassId(classId);
    const target = classes.find((c) => c.id === classId);
    if (target) {
      const smartDate = getSmartSessionDate(target.schedule);
      setSessionDate(smartDate);
      setSelectedMonth(smartDate.slice(0, 7));
    }
  };

  const handlePickSessionDate = (dateStr: string) => {
    hasUserSelectedDateRef.current = true;
    setSessionDate(dateStr);
    if (dateStr && dateStr.length >= 7) {
      setSelectedMonth(dateStr.slice(0, 7));
    }
  };

  const scheduleStatus = getTodayScheduleStatus(selectedClass?.schedule || "");
  const targetMonthDate = useMemo(() => {
    if (!selectedMonth) return new Date();
    const [y, m] = selectedMonth.split("-").map(Number);
    return new Date(y, m - 1, 1);
  }, [selectedMonth]);

  const monthlyDates = useMemo(() => {
    return getMonthlyClassDates(selectedClass?.schedule || "", targetMonthDate);
  }, [selectedClass?.schedule, targetMonthDate]);

  const handlePrevMonth = () => {
    const cur = new Date(targetMonthDate);
    cur.setMonth(cur.getMonth() - 1);
    setSelectedMonth(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`);
  };

  const handleNextMonth = () => {
    const cur = new Date(targetMonthDate);
    cur.setMonth(cur.getMonth() + 1);
    setSelectedMonth(`${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}`);
  };

  const todayStr = formatLocalDate(new Date());

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Điểm Danh Buổi Học
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Học viên Có mặt tính phí, Vắng mặt không tính phí. Hỗ trợ học bù, học thử miễn phí buổi đầu và quản lý học viên trực tiếp.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 active:scale-95 transition-all"
          >
            <UserPlus className="h-4 w-4 text-brand-primary" />
            <span>Thêm HV / Bù / Thử</span>
          </button>
          <button
            onClick={handleSaveAttendance}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 rounded bg-brand-primary px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover active:scale-95 text-center transition-all"
          >
            <Save className="h-4 w-4" />
            <span>Lưu Điểm Danh</span>
          </button>
        </div>
      </div>

      {/* Floating Toast Notification */}
      {toastMsg && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2.5 rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl border border-slate-800 animate-fade-in">
          <div className="flex h-5 w-5 items-center justify-center rounded bg-brand-primary text-white flex-shrink-0">
            <Check className="h-3.5 w-3.5" />
          </div>
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Success notification */}
      {saveSuccess && (
        <div className="flex items-center gap-2.5 rounded border border-emerald-200 bg-emerald-50/80 p-3 text-xs font-medium text-emerald-800 animate-fade-in shadow-xs">
          <div className="flex h-5 w-5 items-center justify-center rounded bg-brand-primary text-white flex-shrink-0">
            <Check className="h-3.5 w-3.5" />
          </div>
          <span>
            Đã lưu kết quả điểm danh thành công! Hệ thống đã tự động cập nhật học phí.
          </span>
        </div>
      )}

      {classes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 bg-white p-12 text-center shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-md bg-emerald-50 text-brand-primary">
            <CheckSquare className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Bạn chưa có lớp học nào để điểm danh
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            Tài khoản của bạn chưa phụ trách lớp học nào. Vui lòng tạo lớp học đầu tiên và thêm học viên để bắt đầu điểm danh.
          </p>
          <a
            href="/coach/classes"
            className="mt-5 flex items-center gap-1.5 rounded bg-brand-primary px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover active:scale-95 transition-all"
          >
            <BookOpen className="h-4 w-4" />
            <span>Tạo Lớp Học Mới</span>
          </a>
        </div>
      ) : (
        <>
          {/* Smart Schedule Status Indicator Bar */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-md bg-slate-900 p-3.5 text-white shadow-xs border border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded bg-white/10 text-brand-primary flex-shrink-0">
                <Clock className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-300">
                    Lịch học cố định của lớp:
                  </span>
                  <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-xs font-bold text-emerald-400 border border-emerald-500/30">
                    {selectedClass?.schedule}
                  </span>
                  {autoClassReason && autoClassReason !== "FALLBACK" && (
                    <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300 border border-amber-400/30">
                      {autoClassReason === "HAPPENING"
                        ? "⚡ Tự động chọn lớp đang diễn ra"
                        : autoClassReason === "RECENTLY_ENDED"
                        ? "⏱️ Tự động chọn lớp vừa kết thúc gần nhất"
                        : "📅 Tự động chọn lớp sắp diễn ra"}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-300 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    Hệ thống tự động nhảy đến lớp đang học (hoặc vừa kết thúc gần nhất) và đúng ngày theo lịch.
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
              {scheduleStatus.status === "HAPPENING" ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-emerald-500 px-2.5 py-1 text-xs font-bold text-white shadow-xs">
                  <span className="h-2 w-2 rounded-full bg-white animate-ping" />
                  {scheduleStatus.message}
                </span>
              ) : scheduleStatus.status === "UPCOMING" ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-blue-500/20 border border-blue-400/30 px-2.5 py-1 text-xs font-medium text-blue-300">
                  <Clock className="h-3.5 w-3.5" />
                  {scheduleStatus.message}
                </span>
              ) : scheduleStatus.status === "PAST" ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  {scheduleStatus.message}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded bg-white/10 px-2.5 py-1 text-xs font-medium text-slate-300">
                  <Calendar className="h-3.5 w-3.5 text-amber-400" />
                  {scheduleStatus.message}
                </span>
              )}

              {/* Nút 1 chạm quay về buổi hôm nay nếu hôm nay có lịch */}
              {scheduleStatus.status !== "NOT_TODAY" && sessionDate !== todayStr && (
                <button
                  type="button"
                  onClick={() => handlePickSessionDate(todayStr)}
                  className="rounded bg-brand-primary px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-primary-hover shadow-xs transition-all"
                >
                  Về Ca Hôm Nay
                </button>
              )}
            </div>
          </div>

          {/* Quick Schedule Session Picker (Các buổi học chuẩn theo lịch trong tháng) */}
          <div className="rounded-md bg-white p-3 shadow-xs border border-slate-200/80">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-brand-primary" />
                  <span>Các buổi học theo lịch trong tháng của lớp ({monthlyDates.length} buổi):</span>
                </span>

                {/* Chọn tháng */}
                <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 shadow-2xs">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    title="Tháng trước"
                    className="p-1 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 active:scale-95 transition-all"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => {
                      if (e.target.value) {
                        setSelectedMonth(e.target.value);
                      }
                    }}
                    className="bg-transparent text-xs font-bold text-brand-primary border-none p-0.5 focus:outline-none cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    title="Tháng sau"
                    className="p-1 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 active:scale-95 transition-all"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <span className="text-[11px] text-slate-400">
                Chạm vào ngày để nhảy ngay đến buổi học đó
              </span>
            </div>

            {monthlyDates.length > 0 ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-0.5 scrollbar-thin">
                {monthlyDates.map((item) => {
                  const isSelected = item.dateStr === sessionDate;
                  const hasData = dataStore.sessions.some(
                    (s) => s.classId === selectedClass?.id && s.date === item.dateStr
                  );

                  return (
                    <button
                      key={item.dateStr}
                      type="button"
                      onClick={() => handlePickSessionDate(item.dateStr)}
                      className={`flex-shrink-0 flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-all shadow-xs ${
                        isSelected
                          ? "bg-brand-primary text-white shadow-brand-primary/20"
                          : hasData
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200/60"
                      }`}
                    >
                      {hasData && (
                        <Check className={`h-3.5 w-3.5 ${isSelected ? "text-white" : "text-emerald-600"}`} />
                      )}
                      <span>{item.label}</span>
                      {item.isToday && (
                        <span
                          className={`rounded px-1 py-0.2 text-[9px] font-bold uppercase ${
                            isSelected ? "bg-white text-brand-primary" : "bg-emerald-600 text-white"
                          }`}
                        >
                          Hôm nay
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-1 italic">
                Không có buổi học nào theo lịch trong tháng {selectedMonth.split("-")[1]}/{selectedMonth.split("-")[0]}.
              </p>
            )}
          </div>

          {/* Session Configuration Card */}
          <div className="rounded-md bg-white p-4 shadow-xs border border-slate-200/80">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {/* Chọn Lớp */}
              <div>
                <label className="text-xs font-semibold text-slate-700">Lớp học cần điểm danh</label>
                <select
                  value={selectedClassId}
                  onChange={(e) => handleSelectClass(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                >
                  {classes.map((cls) => {
                    const isPriv = cls.branchId === "branch-private" || cls.shareWithAdmin === false;
                    return (
                      <option key={cls.id} value={cls.id}>
                        {cls.name} ({cls.level}){isPriv ? " • 🔒 Lớp riêng" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Chọn Ngày */}
              <div>
                <label className="text-xs font-semibold text-slate-700">Ngày diễn ra buổi học</label>
                <div className="relative mt-1">
                  <input
                    type="date"
                    value={sessionDate}
                    onChange={(e) => handlePickSessionDate(e.target.value)}
                    className="w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs font-medium text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Chủ đề bài học cờ vua */}
              <div>
                <label className="text-xs font-semibold text-slate-700">Chủ đề bài học cờ vua</label>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="VD: Khai cuộc Italia, Đòn Ghim, Tàn cuộc Xe..."
                  className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {/* Quick summary bar */}
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium text-slate-600">
                  Sĩ số buổi này: <strong className="text-slate-900">{sessionStudents.length} học viên</strong>
                  {(makeupStudents.length > 0 || trialStudents.length > 0) && (
                    <span className="ml-1 font-semibold text-slate-700">
                      ({classStudents.length + formerStudents.length} chính thức
                      {makeupStudents.length > 0 && (
                        <span className="text-purple-700"> + {makeupStudents.length} học bù</span>
                      )}
                      {trialStudents.length > 0 && (
                        <span className="text-sky-700"> + {trialStudents.length} học thử</span>
                      )}
                      )
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-brand-primary">
                  <span className="h-1.5 w-1.5 rounded-full bg-brand-primary" />
                  Có mặt: {presentCount}
                </span>
                <span className="inline-flex items-center gap-1 font-semibold text-brand-secondary">
                  <span className="h-1.5 w-1.5 rounded-full bg-brand-secondary" />
                  Vắng: {absentCount}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                  <BookOpen className="h-3 w-3 text-amber-600" />
                  Phát sách: {totalBooksInSession} cuốn ({totalBookPriceInSession.toLocaleString("vi-VN")} đ)
                </span>
                {totalLunchInSession > 0 && (
                  <span className="inline-flex items-center gap-1 rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-xs font-medium text-orange-800">
                    <Utensils className="h-3 w-3 text-orange-600" />
                    Ăn trưa: {totalLunchInSession} ({totalLunchFeeInSession.toLocaleString("vi-VN")} đ)
                  </span>
                )}
                {totalOtherFeeInSession > 0 && (
                  <span className="inline-flex items-center gap-1 rounded border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-800">
                    <Tag className="h-3 w-3 text-purple-600" />
                    Khác: {totalOtherFeeInSession.toLocaleString("vi-VN")} đ
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800">
                  Thu nhập sách HLV (+30%): +{coachBookCommissionInSession.toLocaleString("vi-VN")} đ
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                Học phí/buổi: <strong>{selectedClass?.feePerSession.toLocaleString("vi-VN")} đ</strong>
              </span>
            </div>
          </div>

          {/* 1-Click Interactive Attendance List */}
          <div className="rounded-md bg-white shadow-xs border border-slate-200/80 overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 p-3.5 gap-2 bg-slate-50/50">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                  <span>Danh Sách Điểm Danh Buổi Học ({sessionStudents.length} Học Viên)</span>
                  {makeupStudents.length > 0 && (
                    <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-800 border border-purple-200">
                      {makeupStudents.length} học bù
                    </span>
                  )}
                  {trialStudents.length > 0 && (
                    <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 border border-sky-200">
                      {trialStudents.length} học thử
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  Chạm vào nút trạng thái để chuyển đổi [Có mặt] / [Vắng]. Học viên học thử được miễn phí học phí buổi đầu.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded border border-brand-primary/40 bg-brand-primary/10 px-2.5 py-1 text-xs font-semibold text-brand-primary hover:bg-brand-primary/20 transition-all active:scale-95"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Thêm HV / Bù / Thử</span>
                </button>
                <button
                  type="button"
                  onClick={toggleAllAttendance}
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-all active:scale-95 shadow-xs ${
                    isAllPresent
                      ? "border-rose-300 bg-rose-50/80 text-rose-700 hover:bg-rose-100"
                      : "border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100"
                  }`}
                  title={
                    isAllPresent
                      ? "Hiện tại tất cả đang có mặt. Bấm để đổi sang tất cả vắng mặt"
                      : "Bấm để đổi sang tất cả có mặt"
                  }
                >
                  {isAllPresent ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                      <span>Đổi Tất cả [Vắng]</span>
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Đổi Tất cả [Có mặt]</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {sessionStudents.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  Chưa có học viên nào trong buổi học này. Hãy bấm <strong>&ldquo;+ Thêm HV / Bù / Thử&rdquo;</strong> ở trên để thêm học sinh.
                </div>
              ) : (
                sessionStudents.map((std, index) => {
                  const isPresent = records[std.id]?.status === "PRESENT";
                  const currentNote = records[std.id]?.note || "";
                  const isOfficialInClass = classStudents.some((cs) => cs.id === std.id);
                  const isTrial = trialStudentIds.includes(std.id);
                  const isMakeup = !isTrial && makeupStudentIds.includes(std.id);

                  return (
                    <div
                      key={std.id}
                      className={`flex flex-col gap-3 p-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        isTrial
                          ? "bg-sky-50/40 hover:bg-sky-50/60 border-l-4 border-l-sky-500"
                          : isMakeup
                          ? "bg-purple-50/30 hover:bg-purple-50/50 border-l-4 border-l-purple-500"
                          : isPresent
                          ? "bg-white hover:bg-slate-50/70"
                          : "bg-orange-50/30 hover:bg-orange-50/50"
                      }`}
                    >
                      {/* Student Info & Actions */}
                      <div className="flex items-center justify-between sm:justify-start gap-3 flex-1 min-w-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={getStudentAvatarUrl(std.avatar, std.fullName, index)}
                            alt={std.fullName}
                            className="h-9 w-9 rounded object-cover ring-1 ring-slate-200 flex-shrink-0 shadow-xs"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-slate-900 truncate">
                                {std.fullName}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-slate-400">
                                ({std.code})
                              </span>
                              {isTrial && (
                                <span className="inline-flex items-center gap-1 rounded bg-sky-100 border border-sky-300 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">
                                  🎁 Học thử (Miễn phí 0đ)
                                </span>
                              )}
                              {isTrial && !isOfficialInClass && (
                                <button
                                  type="button"
                                  onClick={() => handleConvertTrialToOfficial(std)}
                                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-700 transition-colors shadow-2xs"
                                  title="Chuyển học viên vào lớp chính thức (bắt đầu tính phí từ buổi học sau)"
                                >
                                  <span>Vào chính thức</span>
                                  <ArrowRight className="h-2.5 w-2.5" />
                                </button>
                              )}
                              {isMakeup && (
                                <span className="inline-flex items-center gap-1 rounded bg-purple-100 border border-purple-300 px-1.5 py-0.5 text-[10px] font-bold text-purple-800">
                                  ✨ Học bù (1 buổi)
                                </span>
                              )}
                              {records[std.id]?.notInOriginalSession && (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Mới vào lớp sau buổi này
                                </span>
                              )}
                              {!records[std.id]?.notInOriginalSession && records[std.id]?.joinedLaterDate && (
                                <span className="inline-flex items-center gap-1 rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Vào lớp từ {records[std.id].joinedLaterDate!.slice(8, 10)}/{records[std.id].joinedLaterDate!.slice(5, 7)}
                                </span>
                              )}
                              {std.customFeePerSession && (
                                <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  {std.customFeePerSession.toLocaleString("vi-VN")} đ/buổi
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                              <span>SĐT: {std.parentPhone}</span>
                              {std.birthYear && <span>• Năm sinh: {std.birthYear}</span>}
                            </div>
                          </div>
                        </div>

                        {/* Direct Edit / Delete buttons */}
                        <div className="flex items-center gap-1 sm:ml-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(std)}
                            className="rounded p-1 text-slate-400 hover:text-brand-primary hover:bg-slate-100 transition-colors"
                            title="Sửa thông tin học viên trực tiếp"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStudent(std)}
                            className="rounded p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title={
                              isTrial || isMakeup || !isOfficialInClass
                                ? "Xóa khỏi buổi học này"
                                : "Xóa khỏi danh sách lớp"
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Surcharge & Note & Status Toggle */}
                      {(() => {
                        const rec = records[std.id] || getDefaultRecord(std.id);
                        const recBooksTotal = rec.hasBook
                          ? (rec.books || []).reduce((s, b) => s + (Number(b.price) || 0), 0)
                          : 0;
                        const hasAnySurcharge = Boolean((rec.hasBook && (rec.books || []).length > 0) || rec.hasLunch || rec.hasOther);
                        const totalSurchargeAmount =
                          recBooksTotal +
                          (rec.hasLunch ? Number(rec.lunchFee) || 0 : 0) +
                          (rec.hasOther ? Number(rec.otherFeePrice) || 0 : 0);

                        return (
                          <div className="flex flex-1 flex-col gap-2 sm:items-end">
                            {/* Cột Phụ Phí Đa Tùy Chọn */}
                            <div className="flex flex-col gap-2 w-full sm:items-end">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleSurchargeOpenToggle(std.id)}
                                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all ${
                                    hasAnySurcharge
                                      ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs"
                                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                  }`}
                                >
                                  <Receipt className="h-3.5 w-3.5 text-amber-600" />
                                  <span>Phụ phí</span>
                                  {hasAnySurcharge && (
                                    <span className="rounded-full bg-amber-200/90 px-1.5 py-0.2 text-[10px] font-black text-amber-950">
                                      +{totalSurchargeAmount.toLocaleString("vi-VN")} đ
                                    </span>
                                  )}
                                  {rec.surchargeOpen ? (
                                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                                  )}
                                </button>

                                {/* Tags tóm tắt khi thu gọn */}
                                {!rec.surchargeOpen && hasAnySurcharge && (
                                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                                    {rec.hasBook &&
                                      (rec.books || []).map((book, bIdx) => (
                                        <span
                                          key={bIdx}
                                          className="inline-flex items-center gap-1 rounded bg-amber-100/80 px-2 py-0.5 text-amber-900 font-medium border border-amber-200"
                                        >
                                          <BookOpen className="h-3 w-3 text-amber-600" />
                                          {book.title || "Sách"}: {(book.price || 0).toLocaleString("vi-VN")} đ
                                        </span>
                                      ))}
                                    {rec.hasLunch && (
                                      <span className="inline-flex items-center gap-1 rounded bg-orange-100/80 px-2 py-0.5 text-orange-900 font-medium border border-orange-200">
                                        <Utensils className="h-3 w-3 text-orange-600" />
                                        Ăn trưa: {(rec.lunchFee || DEFAULT_LUNCH_FEE).toLocaleString("vi-VN")} đ
                                      </span>
                                    )}
                                    {rec.hasOther && (
                                      <span className="inline-flex items-center gap-1 rounded bg-purple-100/80 px-2 py-0.5 text-purple-900 font-medium border border-purple-200">
                                        <Tag className="h-3 w-3 text-purple-600" />
                                        {rec.otherFeeTitle || "Khác"}: {(rec.otherFeePrice || 0).toLocaleString("vi-VN")} đ
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>

                              {/* Panel nhập các mục phụ phí khi bấm mở */}
                              {rec.surchargeOpen && (
                                <div className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50/60 p-2.5 animate-fade-in w-full text-xs shadow-xs text-left">
                                  {/* 1. Phát sách (Hỗ trợ phát nhiều cuốn trong 1 buổi) */}
                                  <div className="flex flex-col gap-2 border-b border-amber-200/60 pb-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <label className="flex items-center gap-1.5 font-bold text-amber-950 cursor-pointer min-w-[100px] select-none">
                                        <input
                                          type="checkbox"
                                          checked={!!rec.hasBook}
                                          onChange={() => handleBookToggle(std.id)}
                                          className="h-3.5 w-3.5 rounded text-amber-600 focus:ring-amber-500"
                                        />
                                        <BookOpen className="h-3.5 w-3.5 text-amber-600" />
                                        <span>Phát sách{rec.hasBook && (rec.books?.length || 0) > 1 ? ` (${rec.books.length} cuốn)` : ""}:</span>
                                      </label>

                                      {rec.hasBook && (
                                        <button
                                          type="button"
                                          onClick={() => handleAddBook(std.id)}
                                          className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100 transition-colors"
                                        >
                                          <Plus className="h-3 w-3" />
                                          <span>Thêm sách</span>
                                        </button>
                                      )}
                                    </div>

                                    {rec.hasBook && (
                                      <div className="flex flex-col gap-1.5 pl-0 sm:pl-5">
                                        {(rec.books || []).map((book, bIdx) => (
                                          <div key={bIdx} className="flex flex-1 flex-wrap items-center gap-2">
                                            <select
                                              value={STANDARD_BOOKS.some((b) => b.title === book.title) ? book.title : "CUSTOM"}
                                              onChange={(e) => {
                                                if (e.target.value === "CUSTOM") {
                                                  handleBookTitleChange(std.id, bIdx, "");
                                                } else {
                                                  const found = STANDARD_BOOKS.find((b) => b.title === e.target.value);
                                                  if (found) {
                                                    handleBookTitleChange(std.id, bIdx, found.title);
                                                    handleBookPriceChange(std.id, bIdx, found.price);
                                                  }
                                                }
                                              }}
                                              className="rounded border border-amber-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-brand-primary focus:outline-none"
                                            >
                                              {STANDARD_BOOKS.map((b, idx) => (
                                                <option key={idx} value={b.title}>
                                                  {b.title} ({b.price.toLocaleString("vi-VN")} đ)
                                                </option>
                                              ))}
                                              <option value="CUSTOM">-- Sách khác (Tự nhập) --</option>
                                            </select>

                                            {!STANDARD_BOOKS.some((b) => b.title === book.title) && (
                                              <input
                                                type="text"
                                                value={book.title || ""}
                                                onChange={(e) => handleBookTitleChange(std.id, bIdx, e.target.value)}
                                                placeholder="Tên sách cờ vua..."
                                                className="flex-1 min-w-[140px] rounded border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none"
                                              />
                                            )}

                                            <div className="relative w-28">
                                              <input
                                                type="number"
                                                step="5000"
                                                value={book.price || 0}
                                                onChange={(e) => handleBookPriceChange(std.id, bIdx, Number(e.target.value))}
                                                placeholder="Giá sách"
                                                className="w-full rounded border border-amber-300 bg-white py-1 pl-2 pr-5 text-xs font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                                              />
                                              <span className="pointer-events-none absolute right-2 top-1 text-[10px] font-bold text-slate-400">
                                                đ
                                              </span>
                                            </div>

                                            <span className="text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                                              (+30%: {Math.round((book.price || 0) * 0.3).toLocaleString("vi-VN")} đ)
                                            </span>

                                            <button
                                              type="button"
                                              onClick={() => handleRemoveBook(std.id, bIdx)}
                                              title="Xóa cuốn sách này"
                                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  {/* 2. Ăn trưa */}
                                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 border-b border-amber-200/60 pb-2">
                                    <label className="flex items-center gap-1.5 font-bold text-orange-950 cursor-pointer min-w-[100px] select-none">
                                      <input
                                        type="checkbox"
                                        checked={!!rec.hasLunch}
                                        onChange={() => handleLunchToggle(std.id)}
                                        className="h-3.5 w-3.5 rounded text-orange-600 focus:ring-orange-500"
                                      />
                                      <Utensils className="h-3.5 w-3.5 text-orange-600" />
                                      <span>Ăn trưa:</span>
                                    </label>

                                    {rec.hasLunch && (
                                      <div className="flex flex-1 items-center gap-2">
                                        <div className="relative w-36">
                                          <input
                                            type="number"
                                            step="5000"
                                            value={rec.lunchFee || DEFAULT_LUNCH_FEE}
                                            onChange={(e) => handleLunchFeeChange(std.id, Number(e.target.value))}
                                            placeholder="Tiền ăn trưa"
                                            className="w-full rounded border border-orange-300 bg-white py-1 pl-2 pr-5 text-xs font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                                          />
                                          <span className="pointer-events-none absolute right-2 top-1 text-[10px] font-bold text-slate-400">
                                            đ/suất
                                          </span>
                                        </div>
                                        <span className="text-[11px] text-slate-500 font-medium">
                                          (Mặc định 50.000 đ)
                                        </span>
                                      </div>
                                    )}
                                  </div>

                                  {/* 3. Tùy chọn khác */}
                                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                    <label className="flex items-center gap-1.5 font-bold text-purple-950 cursor-pointer min-w-[100px] select-none">
                                      <input
                                        type="checkbox"
                                        checked={!!rec.hasOther}
                                        onChange={() => handleOtherToggle(std.id)}
                                        className="h-3.5 w-3.5 rounded text-purple-600 focus:ring-purple-500"
                                      />
                                      <Tag className="h-3.5 w-3.5 text-purple-600" />
                                      <span>Tùy chọn:</span>
                                    </label>

                                    {rec.hasOther && (
                                      <div className="flex flex-1 flex-wrap items-center gap-2">
                                        <input
                                          type="text"
                                          value={rec.otherFeeTitle || ""}
                                          onChange={(e) => handleOtherTitleChange(std.id, e.target.value)}
                                          placeholder="Tên khoản thu (VD: Đồng phục, Lệ phí giải, Tài liệu)..."
                                          className="flex-1 min-w-[180px] rounded border border-purple-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-brand-primary focus:outline-none"
                                        />
                                        <div className="relative w-32">
                                          <input
                                            type="number"
                                            step="10000"
                                            value={rec.otherFeePrice || 0}
                                            onChange={(e) => handleOtherPriceChange(std.id, Number(e.target.value))}
                                            placeholder="Số tiền"
                                            className="w-full rounded border border-purple-300 bg-white py-1 pl-2 pr-5 text-xs font-bold text-slate-900 focus:border-brand-primary focus:outline-none"
                                          />
                                          <span className="pointer-events-none absolute right-2 top-1 text-[10px] font-bold text-slate-400">
                                            đ
                                          </span>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="flex w-full items-center gap-2">
                              {/* Quick Note input */}
                              <input
                                type="text"
                                value={currentNote}
                                onChange={(e) => handleNoteChange(std.id, e.target.value)}
                                placeholder="Nhận xét buổi học (tùy chọn)..."
                                className="w-full rounded border border-slate-200 bg-slate-50/50 px-2.5 py-1 text-xs text-slate-800 placeholder-slate-400 focus:border-brand-primary focus:bg-white focus:outline-none"
                              />

                              {/* 1-Click Big Button */}
                              <button
                                type="button"
                                onClick={() => toggleStatus(std.id)}
                                className={`flex min-w-[95px] items-center justify-center gap-1 rounded px-3 py-1 text-xs font-semibold transition-all duration-150 active:scale-95 shadow-xs ${
                                  isPresent
                                    ? "bg-brand-primary text-white hover:bg-brand-primary-hover"
                                    : "bg-brand-secondary text-white hover:bg-brand-secondary-hover"
                                }`}
                              >
                                {isPresent ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" />
                                    <span>Có mặt</span>
                                  </>
                                ) : (
                                  <>
                                    <X className="h-3.5 w-3.5" />
                                    <span>Vắng mặt</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Save Bar */}
            <div className="flex flex-col sm:flex-row items-center justify-between border-t border-slate-100 bg-slate-50/50 p-3.5 gap-3">
              <span className="text-xs text-slate-500">
                Tổng cộng: <strong className="text-brand-primary">{presentCount} Có mặt</strong> • <strong className="text-brand-secondary">{absentCount} Vắng mặt</strong>
              </span>
              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={toggleAllAttendance}
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-all active:scale-95 shadow-xs ${
                    isAllPresent
                      ? "border-rose-300 bg-rose-50/80 text-rose-700 hover:bg-rose-100"
                      : "border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100"
                  }`}
                >
                  {isAllPresent ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                      <span>Đổi Tất cả [Vắng]</span>
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Đổi Tất cả [Có mặt]</span>
                    </>
                  )}
                </button>
                <button
                  onClick={handleSaveAttendance}
                  className="flex items-center gap-1.5 rounded bg-brand-primary px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover active:scale-95 transition-all"
                >
                  <Save className="h-4 w-4" />
                  <span>Lưu Điểm Danh</span>
                </button>
              </div>
            </div>
          </div>

          {/* Past Sessions History in Month */}
          <div className="rounded-md bg-white p-4 shadow-xs border border-slate-200/80">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
              <History className="h-4 w-4 text-brand-primary" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Lịch Sử Các Buổi Đã Điểm Danh ({selectedClass?.name}) — Tháng {historyMonth}/{historyYear}
              </h3>
            </div>

            <div className="mt-2 divide-y divide-slate-100">
              {pastSessions.length === 0 ? (
                <div className="py-4 text-center text-xs text-slate-400">
                  Chưa có buổi học nào được lưu cho lớp này trong tháng {historyMonth}/{historyYear}.
                </div>
              ) : (
                pastSessions.map((sess) => {
                  const pCount = sess.records.filter((r) => r.status === "PRESENT").length;
                  const aCount = sess.records.length - pCount;
                  const isCurrentDate = sess.date === sessionDate;

                  return (
                    <div
                      key={sess.id}
                      onClick={() => handlePickSessionDate(sess.date)}
                      className={`flex cursor-pointer items-center justify-between py-2.5 px-2 transition-colors hover:bg-slate-50 ${
                        isCurrentDate ? "bg-emerald-50/60 font-semibold rounded text-emerald-950" : "rounded"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {new Date(sess.date).toLocaleDateString("vi-VN", {
                              weekday: "short",
                              day: "2-digit",
                              month: "2-digit",
                              year: "numeric",
                            })}
                          </span>
                          {sess.topic?.trim() ? (
                            <span className="text-xs text-slate-500">— {sess.topic}</span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-brand-primary font-semibold">
                          {pCount} Có mặt
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="text-brand-secondary font-semibold">
                          {aCount} Vắng
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}

      {/* ============================================================= */}
      {/* MODAL THÊM HỌC VIÊN / HỌC BÙ TRỰC TIẾP                        */}
      {/* ============================================================= */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-lg rounded-lg bg-white shadow-xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 p-4 bg-slate-50/50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Thêm Học Viên Vào Buổi Học
                </h3>
                <p className="text-xs text-slate-500">
                  Lớp: <strong className="text-slate-800">{selectedClass?.name}</strong> • Ngày: {sessionDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tab: HỌC BÙ vs HỌC THỬ vs HỌC VIÊN CHÍNH THỨC */}
            <div className="grid grid-cols-3 p-2.5 gap-1.5 bg-slate-100 border-b border-slate-200 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setAddTab("TRIAL")}
                className={`py-1.5 px-2 rounded transition-all flex items-center justify-center gap-1.5 ${
                  addTab === "TRIAL"
                    ? "bg-sky-600 text-white shadow-xs"
                    : "text-slate-600 hover:bg-white/60"
                }`}
              >
                <Gift className="h-3.5 w-3.5" />
                <span>Học Thử (Miễn Phí)</span>
              </button>
              <button
                type="button"
                onClick={() => setAddTab("MAKEUP")}
                className={`py-1.5 px-2 rounded transition-all flex items-center justify-center gap-1.5 ${
                  addTab === "MAKEUP"
                    ? "bg-purple-600 text-white shadow-xs"
                    : "text-slate-600 hover:bg-white/60"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Học Bù (1 Buổi)</span>
              </button>
              <button
                type="button"
                onClick={() => setAddTab("OFFICIAL")}
                className={`py-1.5 px-2 rounded transition-all flex items-center justify-center gap-1.5 ${
                  addTab === "OFFICIAL"
                    ? "bg-brand-primary text-white shadow-xs"
                    : "text-slate-600 hover:bg-white/60"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>Vào Chính Thức</span>
              </button>
            </div>

            {/* Note banner explaining the choice */}
            <div className={`p-2.5 text-xs border-b ${
              addTab === "TRIAL"
                ? "bg-sky-50 text-sky-950 border-sky-200"
                : addTab === "MAKEUP"
                ? "bg-purple-50 text-purple-900 border-purple-200"
                : "bg-emerald-50 text-emerald-900 border-emerald-200"
            }`}>
              {addTab === "TRIAL" ? (
                <p>
                  🎁 <strong>Chế độ Học Thử:</strong> Buổi học thử đầu tiên <strong>miễn phí 100% học phí</strong>. Học viên chưa được thêm vào danh sách chính thức của lớp; từ buổi sau nếu tiếp tục học sẽ bắt đầu tính phí.
                </p>
              ) : addTab === "MAKEUP" ? (
                <p>
                  ⭐ <strong>Chế độ Học Bù:</strong> Học sinh này sẽ chỉ tham gia và ghi nhận điểm danh ở buổi học ngày {sessionDate}, <strong>không bị thêm</strong> vào danh sách cố định của lớp.
                </p>
              ) : (
                <p>
                  👤 <strong>Học viên Chính Thức:</strong> Học sinh này sẽ được thêm vào danh sách cố định của lớp <strong>{selectedClass?.name}</strong> cho tất cả các buổi học sau này.
                </p>
              )}
            </div>

            {/* Mode: Chọn có sẵn vs Tạo mới */}
            <div className="flex items-center gap-4 px-4 pt-3 text-xs font-medium text-slate-700">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="addMode"
                  checked={addMode === "SELECT"}
                  onChange={() => setAddMode("SELECT")}
                  className="text-brand-primary focus:ring-brand-primary"
                />
                <span>Chọn học sinh có sẵn của tôi</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="addMode"
                  checked={addMode === "CREATE"}
                  onChange={() => setAddMode("CREATE")}
                  className="text-brand-primary focus:ring-brand-primary"
                />
                <span>Tạo học sinh mới</span>
              </label>
            </div>

            <div className="p-4 overflow-y-auto flex-1">
              {addMode === "SELECT" ? (
                <div className="space-y-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={studentSearchKeyword}
                      onChange={(e) => setStudentSearchKeyword(e.target.value)}
                      placeholder="Tìm kiếm theo Tên, Số điện thoại phụ huynh hoặc Mã..."
                      className="w-full rounded border border-slate-200 bg-slate-50/50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 rounded border border-slate-200">
                    {candidateStudents.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        Không tìm thấy học sinh phù hợp nào để thêm.
                      </div>
                    ) : (
                      candidateStudents.slice(0, 30).map((std) => {
                        const trialHistory = addTab === "TRIAL" ? hasUsedFreeTrial(std.id) : { used: false };
                        return (
                          <div
                            key={std.id}
                            className="flex items-center justify-between gap-2 p-2.5 hover:bg-slate-50 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold text-slate-900">{std.fullName}</span>
                                <span className="text-[10px] font-mono text-slate-400">({std.code})</span>
                                {std.status === "TRIAL" && (
                                  <span className="rounded bg-sky-50 border border-sky-200 px-1 py-0.2 text-[10px] font-semibold text-sky-700">
                                    Học thử
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                SĐT: {std.parentPhone || "Trống"} • Trình độ: {std.currentLevel || "Nhập môn"}
                              </p>
                              {trialHistory.used && (
                                <p className="mt-0.5 text-[10px] font-semibold text-amber-700">
                                  ⚠️ Đã dùng 1 buổi học thử miễn phí ({trialHistory.date}
                                  {trialHistory.className ? ` - ${trialHistory.className}` : ""}). Buổi sau cần tính phí.
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleAddExistingStudent(std)}
                              className={`flex-shrink-0 rounded px-2.5 py-1 text-xs font-semibold transition-all ${
                                addTab === "TRIAL"
                                  ? trialHistory.used
                                    ? "bg-amber-600 text-white hover:bg-amber-700"
                                    : "bg-sky-600 text-white hover:bg-sky-700"
                                  : addTab === "MAKEUP"
                                  ? "bg-purple-600 text-white hover:bg-purple-700"
                                  : "bg-brand-primary text-white hover:bg-brand-primary-hover"
                              }`}
                            >
                              {addTab === "TRIAL"
                                ? trialHistory.used
                                  ? "Vẫn Cho Thử"
                                  : "Chọn Học Thử"
                                : addTab === "MAKEUP"
                                ? "Chọn Học Bù"
                                : "Thêm Vào Lớp"}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateStudent} className="space-y-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-700">Họ và tên học sinh *</label>
                    <input
                      type="text"
                      required
                      value={newStudentForm.fullName}
                      onChange={(e) => setNewStudentForm({ ...newStudentForm, fullName: e.target.value })}
                      placeholder="VD: Nguyễn Tuấn Minh"
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-semibold text-slate-700">Năm sinh</label>
                      <input
                        type="number"
                        min="2010"
                        max="2025"
                        value={newStudentForm.birthYear}
                        onChange={(e) => setNewStudentForm({ ...newStudentForm, birthYear: Number(e.target.value) })}
                        className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700">SĐT phụ huynh</label>
                      <input
                        type="tel"
                        value={newStudentForm.parentPhone}
                        onChange={(e) => setNewStudentForm({ ...newStudentForm, parentPhone: e.target.value })}
                        placeholder="0912... (không bắt buộc)"
                        className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-semibold text-slate-700">Tên phụ huynh</label>
                      <input
                        type="text"
                        value={newStudentForm.parentName}
                        onChange={(e) => setNewStudentForm({ ...newStudentForm, parentName: e.target.value })}
                        placeholder="VD: Anh Nam"
                        className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-700">Đơn giá riêng (nếu có)</label>
                      <input
                        type="number"
                        step="10000"
                        value={newStudentForm.customFee}
                        onChange={(e) => setNewStudentForm({ ...newStudentForm, customFee: e.target.value })}
                        placeholder={`Mặc định: ${selectedClass?.feePerSession.toLocaleString("vi-VN")} đ`}
                        className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700">Ghi chú</label>
                    <input
                      type="text"
                      value={newStudentForm.notes}
                      onChange={(e) => setNewStudentForm({ ...newStudentForm, notes: e.target.value })}
                      placeholder={
                        addTab === "TRIAL"
                          ? "VD: Học thử buổi đầu theo giới thiệu..."
                          : "VD: Đổi lịch từ thứ 3 sang học bù..."
                      }
                      className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                    />
                  </div>

                  <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setIsAddModalOpen(false)}
                      className="rounded border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className={`rounded px-4 py-1.5 text-xs font-semibold text-white shadow-xs ${
                        addTab === "TRIAL"
                          ? "bg-sky-600 hover:bg-sky-700"
                          : addTab === "MAKEUP"
                          ? "bg-purple-600 hover:bg-purple-700"
                          : "bg-brand-primary hover:bg-brand-primary-hover"
                      }`}
                    >
                      {addTab === "TRIAL"
                        ? "Tạo & Thêm Học Thử"
                        : addTab === "MAKEUP"
                        ? "Tạo & Thêm Học Bù"
                        : "Tạo & Thêm Vào Lớp"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL SỬA HỌC VIÊN TRỰC TIẾP                                  */}
      {/* ============================================================= */}
      {isEditModalOpen && editingStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-md rounded-lg bg-white shadow-xl border border-slate-200 overflow-hidden flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 p-4 bg-slate-50/50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Sửa Thông Tin Học Viên
                </h3>
                <p className="text-xs text-slate-500">
                  Mã học viên: <strong className="font-mono">{editingStudent.code}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsEditModalOpen(false);
                  setEditingStudent(null);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateStudent} className="p-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Họ và tên học sinh *</label>
                <input
                  type="text"
                  required
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-semibold text-slate-700">Năm sinh</label>
                  <input
                    type="number"
                    min="2010"
                    max="2025"
                    value={editForm.birthYear}
                    onChange={(e) => setEditForm({ ...editForm, birthYear: Number(e.target.value) })}
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">SĐT phụ huynh</label>
                  <input
                    type="tel"
                    value={editForm.parentPhone}
                    onChange={(e) => setEditForm({ ...editForm, parentPhone: e.target.value })}
                    placeholder="0912... (không bắt buộc)"
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-semibold text-slate-700">Tên phụ huynh</label>
                  <input
                    type="text"
                    value={editForm.parentName}
                    onChange={(e) => setEditForm({ ...editForm, parentName: e.target.value })}
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Đơn giá riêng (VNĐ/buổi)</label>
                  <input
                    type="number"
                    step="10000"
                    value={editForm.customFee}
                    onChange={(e) => setEditForm({ ...editForm, customFee: e.target.value })}
                    placeholder="Để trống nếu theo lớp"
                    className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700">Ghi chú</label>
                <input
                  type="text"
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="mt-1 w-full rounded border border-slate-200 bg-slate-50/50 p-2 text-xs text-slate-900 focus:border-brand-primary focus:bg-white focus:outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditModalOpen(false);
                    setEditingStudent(null);
                  }}
                  className="rounded border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded bg-brand-primary px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover"
                >
                  Cập Nhật Học Viên
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CoachAttendancePage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500">Đang tải dữ liệu điểm danh...</div>}>
      <AttendanceContent />
    </Suspense>
  );
}
