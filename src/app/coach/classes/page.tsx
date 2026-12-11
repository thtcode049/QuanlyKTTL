"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  GraduationCap,
  Users,
  Calendar,
  DollarSign,
  Plus,
  Search,
  CheckCircle2,
  MapPin,
  Clock,
  ArrowRight,
  UserPlus,
  Check,
  X,
  Sparkles,
  Edit2,
  Trash2,
  MoreVertical,
  Camera,
  Phone,
  Copy,
  Info,
  User,
  HelpCircle,
  FileSpreadsheet,
} from "lucide-react";
import {
  dataStore,
  ClassroomData,
  StudentData,
  resolveCanonicalCoachId,
  getCoachClasses,
  getCoachStudents,
  getClassBranchName,
  generateNextStudentCode,
  findDuplicateStudentByNameAndPhone,
} from "@/lib/data-store";
import { formatCurrencyVND } from "@/lib/vietqr";
import { getStudentAvatarUrl } from "@/lib/chess-avatars";
import { StudentProfileModal } from "@/components/student-profile-modal";
import { StudentContextMenu, ContextMenuPosition } from "@/components/student-context-menu";
import { BatchImportStudentsModal } from "@/components/batch-import-students-modal";

export default function CoachClassesPage() {
  const [currentCoachId, setCurrentCoachId] = useState<string>("");
  const [currentCoachEmail, setCurrentCoachEmail] = useState<string>("");
  const [classes, setClasses] = useState<ClassroomData[]>([]);
  const [students, setStudents] = useState<StudentData[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [searchTerm, setSearchTerm] = useState("");

  // Tải thông tin tài khoản HLV hiện tại từ localStorage và đồng bộ Supabase PostgreSQL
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
      // Ở giao diện HLV, chỉ hiển thị lớp học và học viên do chính HLV phụ trách
      const myClasses = getCoachClasses(coachId, coachEmail);
      setClasses(myClasses);
      setSelectedClassId((prev) => (myClasses.some((c) => c.id === prev) ? prev : myClasses[0]?.id || ""));

      const myStudents = getCoachStudents(coachId, coachEmail);
      setStudents(myStudents);
    };

    updateDisplay();

    // Đồng bộ tức thì từ Supabase PostgreSQL qua API
    dataStore.syncWithDatabase().then(() => {
      updateDisplay();
    });
  }, []);

  // Toast notification
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Student Profile Modal State
  const [profileStudent, setProfileStudent] = useState<StudentData | null>(null);
  const [isProfileOpen, setIsProfileOpen] = useState(false);

  // Custom Context Menu State
  const [contextMenuStudent, setContextMenuStudent] = useState<StudentData | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<ContextMenuPosition | null>(null);
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);

  // Inline Editing State
  const [inlineEditingId, setInlineEditingId] = useState<string | null>(null);
  const [inlineForm, setInlineForm] = useState({
    fullName: "",
    birthYear: 2018 as number | string,
    parentPhone: "",
    customFee: "",
    notes: "",
  });

  // Modal State: Thêm học viên mới
  const [isAddStudentOpen, setIsAddStudentOpen] = useState(false);
  const [isBatchImportOpen, setIsBatchImportOpen] = useState(false);
  const [addStudentTab, setAddStudentTab] = useState<"EXISTING" | "NEW">("EXISTING");
  const [existingSearch, setExistingSearch] = useState("");
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentBirthYear, setNewStudentBirthYear] = useState("");
  const [newParentPhone, setNewParentPhone] = useState("");
  const [newStudentNotes, setNewStudentNotes] = useState("");
  const [newCustomFee, setNewCustomFee] = useState("");
  const [sessionAddedCount, setSessionAddedCount] = useState(0);

  // Modal State: Tạo lớp mới
  const [isCreateClassOpen, setIsCreateClassOpen] = useState(false);
  const [newClassName, setNewClassName] = useState("");
  const [newClassLevel, setNewClassLevel] = useState("Nhập môn");
  const [newClassCustomLevel, setNewClassCustomLevel] = useState("");
  const [newClassBranch, setNewClassBranch] = useState("branch-1");
  const [newClassCustomBranch, setNewClassCustomBranch] = useState("");
  const [newClassSchedule, setNewClassSchedule] = useState("Thứ 4 & Thứ 7 (18:00 - 19:30)");
  const [newClassFee, setNewClassFee] = useState("160000");
  const [newClassShareWithAdmin, setNewClassShareWithAdmin] = useState(true);

  // Modal State: Sửa thông tin lớp
  const [isEditClassOpen, setIsEditClassOpen] = useState(false);
  const [editClassName, setEditClassName] = useState("");
  const [editClassLevel, setEditClassLevel] = useState("Nhập môn");
  const [editClassCustomLevel, setEditClassCustomLevel] = useState("");
  const [editClassBranch, setEditClassBranch] = useState("branch-1");
  const [editClassCustomBranch, setEditClassCustomBranch] = useState("");
  const [editClassSchedule, setEditClassSchedule] = useState("");
  const [editClassFee, setEditClassFee] = useState("");
  const [editClassShareWithAdmin, setEditClassShareWithAdmin] = useState(true);

  const selectedClass = classes.find((c) => c.id === selectedClassId) || classes[0];
  const branchInfo = dataStore.branches.find((b) => b.id === selectedClass?.branchId);

  const refreshCoachStudents = (coachId = currentCoachId, coachEmail = currentCoachEmail) => {
    const myStudents = getCoachStudents(coachId, coachEmail);
    setStudents(myStudents);
  };

  // Danh sách học viên thuộc riêng HLV hiện tại chưa tham gia lớp đang chọn
  const availableExistingStudents = students.filter(
    (s) => s.status !== "DELETED" && !s.classIds.includes(selectedClass?.id || "")
  );

  // Học sinh của lớp đang chọn
  const classStudents = students.filter(
    (s) =>
      s.status !== "DELETED" &&
      s.classIds.includes(selectedClass?.id || "") &&
      (s.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.parentPhone.includes(searchTerm))
  );

  // Xử lý mở Hồ sơ học viên
  const handleOpenProfile = (student: StudentData) => {
    setProfileStudent(student);
    setIsProfileOpen(true);
  };

  // Cập nhật học sinh từ Modal Profile
  const handleStudentUpdated = (updated: StudentData) => {
    refreshCoachStudents();
    setProfileStudent(updated);
    showToast(`Đã cập nhật hồ sơ học viên ${updated.fullName}!`);
  };

  // Context Menu: Bấm chuột phải
  const handleContextMenu = (e: React.MouseEvent, student: StudentData) => {
    e.preventDefault();
    setContextMenuStudent(student);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setIsContextMenuOpen(true);
  };

  // Context Menu: Bấm vào nút "..." tinh gọn
  const handleMoreButtonClick = (e: React.MouseEvent, student: StudentData) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenuStudent(student);
    setContextMenuPos({ x: rect.left - 180, y: rect.bottom + 6 });
    setIsContextMenuOpen(true);
  };

  // Bắt đầu sửa nhanh trực tiếp (Inline Editing)
  const handleStartInlineEdit = (student: StudentData) => {
    setInlineEditingId(student.id);
    setInlineForm({
      fullName: student.fullName,
      birthYear: student.birthYear ?? "",
      parentPhone: student.parentPhone,
      customFee: student.customFeePerSession ? String(student.customFeePerSession) : "",
      notes: student.notes || "",
    });
  };

  // Lưu chỉnh sửa nhanh
  const handleSaveInlineEdit = async (studentId: string) => {
    if (!inlineForm.fullName.trim()) {
      alert("Họ tên học viên không được để trống!");
      return;
    }
    const updated = await dataStore.updateStudent(studentId, {
      fullName: inlineForm.fullName.trim(),
      birthYear: inlineForm.birthYear !== "" ? Number(inlineForm.birthYear) : undefined,
      parentName: "",
      parentPhone: inlineForm.parentPhone.trim(),
      customFeePerSession: inlineForm.customFee.trim() ? Number(inlineForm.customFee) : undefined,
      notes: inlineForm.notes.trim(),
    });

    if (updated) {
      refreshCoachStudents();
      setInlineEditingId(null);
      showToast(`Đã lưu thay đổi học viên ${updated.fullName}!`);
    }
  };

  // Hủy chỉnh sửa nhanh
  const handleCancelInlineEdit = () => {
    setInlineEditingId(null);
  };

  // Cài đặt đơn giá học phí riêng
  const handleSetCustomFee = async (student: StudentData) => {
    const current = student.customFeePerSession ?? selectedClass?.feePerSession;
    const input = window.prompt(
      `Cài đặt học phí riêng (ưu đãi/học bổng) cho học viên "${student.fullName}":\n(Nhập số tiền VNĐ/buổi, hoặc để trống để dùng giá lớp chuẩn)`,
      current ? String(current) : ""
    );

    if (input !== null) {
      const parsed = parseFloat(input.trim());
      await dataStore.updateStudentFee(student.id, isNaN(parsed) || parsed <= 0 ? null : parsed);
      refreshCoachStudents();
      showToast(`Đã cập nhật học phí cho học viên ${student.fullName}!`);
    }
  };

  // Thêm học viên mới vào lớp (tự động chống trùng Tên + SĐT trong danh sách của HLV)
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudentName.trim()) return;

    const myStudents = getCoachStudents(currentCoachId, currentCoachEmail);
    const existingDuplicate = findDuplicateStudentByNameAndPhone(
      myStudents,
      newStudentName,
      newParentPhone
    );

    if (existingDuplicate) {
      const updatedClassIds = selectedClass
        ? Array.from(new Set([...existingDuplicate.classIds, selectedClass.id]))
        : existingDuplicate.classIds;
      await dataStore.updateStudent(existingDuplicate.id, {
        classIds: updatedClassIds,
        ...(existingDuplicate.status === "TRIAL" ? { status: "ACTIVE" } : {}),
        ...(!existingDuplicate.birthYear && newStudentBirthYear.trim()
          ? { birthYear: parseInt(newStudentBirthYear) }
          : {}),
        ...(newCustomFee ? { customFeePerSession: Number(newCustomFee) } : {}),
      });
      refreshCoachStudents();
      setIsAddStudentOpen(false);
      showToast(
        `Học viên "${existingDuplicate.fullName}" (${existingDuplicate.code}) đã tồn tại cùng Tên & SĐT — đã tự động thêm vào lớp thay vì tạo mã trùng!`
      );
      setNewStudentName("");
      setNewParentPhone("");
      setNewStudentBirthYear("");
      setNewStudentNotes("");
      setNewCustomFee("");
      return;
    }

    const newCode = generateNextStudentCode(dataStore.students.map((s) => s.code));
    const newStudent: StudentData = {
      id: `std-${Date.now()}`,
      code: newCode,
      fullName: newStudentName.trim(),
      birthYear: newStudentBirthYear.trim() ? parseInt(newStudentBirthYear) : undefined,
      parentName: "",
      parentPhone: newParentPhone.trim(),
      currentLevel: selectedClass?.level || undefined,
      notes: newStudentNotes.trim(),
      classIds: selectedClass ? [selectedClass.id] : [],
      customFeePerSession: newCustomFee ? Number(newCustomFee) : undefined,
      createdByCoachId: currentCoachId || undefined,
    };

    await dataStore.addStudent(newStudent);
    refreshCoachStudents();
    setIsAddStudentOpen(false);
    showToast(`Đã thêm học viên mới ${newStudent.fullName} vào lớp!`);

    // Reset form
    setNewStudentName("");
    setNewParentPhone("");
    setNewStudentBirthYear("");
    setNewStudentNotes("");
    setNewCustomFee("");
  };

  // Ghi danh học viên đã có của HLV vào lớp học này (Không tự đóng bảng, cho phép thêm nhiều học viên tùy ý)
  const handleEnrollExisting = async (studentId: string) => {
    if (!selectedClass) return;
    const myStudents = getCoachStudents(currentCoachId, currentCoachEmail);
    const std = myStudents.find((s) => s.id === studentId);
    if (!std) return;

    if (!std.classIds.includes(selectedClass.id)) {
      const updatedClassIds = [...std.classIds, selectedClass.id];
      await dataStore.updateStudent(std.id, {
        classIds: updatedClassIds,
        ...(std.status === "TRIAL" ? { status: "ACTIVE" } : {}),
      });
      refreshCoachStudents();
      setSessionAddedCount((prev) => prev + 1);
      showToast(`Đã thêm "${std.fullName}" vào lớp! Tiếp tục chọn thêm học viên tùy ý.`);
      // Không tắt bảng thêm học sinh ngay, cho phép HLV tự bấm đóng khi hoàn tất
    }
  };

  // Mở modal tạo lớp mới với dữ liệu reset chuẩn
  const openCreateClassModal = () => {
    setNewClassName("");
    setNewClassLevel("Nhập môn");
    setNewClassCustomLevel("");
    setNewClassBranch(dataStore.branches[0]?.id || "branch-1");
    setNewClassCustomBranch("");
    setNewClassSchedule("Thứ 4 & Thứ 7 (18:00 - 19:30)");
    setNewClassFee("160000");
    setNewClassShareWithAdmin(true);
    setIsCreateClassOpen(true);
  };

  // Tạo lớp mới
  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClassName.trim()) return;

    const finalLevel = newClassLevel === "Tùy chỉnh" ? (newClassCustomLevel.trim() || "Tùy chỉnh") : newClassLevel;
    
    let resolvedBranchId = newClassBranch;
    let resolvedCustomBranch: string | undefined = undefined;

    if (newClassBranch === "CUSTOM") {
      resolvedBranchId = "branch-private";
      resolvedCustomBranch = newClassCustomBranch.trim() || "Lớp riêng của HLV";
    } else if (newClassBranch === "branch-private") {
      resolvedBranchId = "branch-private";
      resolvedCustomBranch = "Lớp riêng của HLV";
    }

    const newCls: ClassroomData = {
      id: `class-${Date.now()}`,
      name: newClassName.trim(),
      level: finalLevel,
      feePerSession: parseFloat(newClassFee) || 160000,
      schedule: newClassSchedule.trim(),
      branchId: resolvedBranchId,
      customBranchName: resolvedCustomBranch,
      coachId: currentCoachId,
      isActive: true,
      shareWithAdmin: newClassShareWithAdmin,
    };

    await dataStore.addClass(newCls);
    const myClasses = getCoachClasses(currentCoachId, currentCoachEmail);
    setClasses(myClasses);
    setSelectedClassId(newCls.id);
    setIsCreateClassOpen(false);
    setNewClassName("");
    setNewClassCustomLevel("");
    setNewClassCustomBranch("");
    showToast(`Đã tạo lớp học mới: ${newCls.name}!`);
  };

  const openEditClassModal = (targetCls?: ClassroomData) => {
    const clsToEdit = targetCls || selectedClass;
    if (!clsToEdit) return;
    setEditClassName(clsToEdit.name);
    if (["Nhập môn", "Cơ bản", "Nâng cao", "Đội tuyển"].includes(clsToEdit.level)) {
      setEditClassLevel(clsToEdit.level);
      setEditClassCustomLevel("");
    } else {
      setEditClassLevel("Tùy chỉnh");
      setEditClassCustomLevel(clsToEdit.level);
    }
    
    if (clsToEdit.branchId === "branch-private") {
      if (clsToEdit.customBranchName && clsToEdit.customBranchName !== "Lớp riêng của HLV") {
        setEditClassBranch("CUSTOM");
        setEditClassCustomBranch(clsToEdit.customBranchName);
      } else {
        setEditClassBranch("branch-private");
        setEditClassCustomBranch("");
      }
    } else {
      setEditClassBranch(clsToEdit.branchId);
      setEditClassCustomBranch(clsToEdit.customBranchName || "");
    }

    setEditClassSchedule(clsToEdit.schedule);
    setEditClassFee(clsToEdit.feePerSession.toString());
    setEditClassShareWithAdmin(clsToEdit.shareWithAdmin !== false);
    setSelectedClassId(clsToEdit.id);
    setIsEditClassOpen(true);
  };

  const handleUpdateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !editClassName.trim()) return;

    const finalLevel = editClassLevel === "Tùy chỉnh" ? (editClassCustomLevel.trim() || "Tùy chỉnh") : editClassLevel;
    
    let resolvedBranchId = editClassBranch;
    let resolvedCustomBranch: string | undefined = undefined;

    if (editClassBranch === "CUSTOM") {
      resolvedBranchId = "branch-private";
      resolvedCustomBranch = editClassCustomBranch.trim() || "Lớp riêng của HLV";
    } else if (editClassBranch === "branch-private") {
      resolvedBranchId = "branch-private";
      resolvedCustomBranch = "Lớp riêng của HLV";
    }

    await dataStore.updateClass(selectedClass.id, {
      name: editClassName.trim(),
      level: finalLevel,
      branchId: resolvedBranchId,
      customBranchName: resolvedCustomBranch,
      schedule: editClassSchedule.trim(),
      feePerSession: parseFloat(editClassFee) || selectedClass.feePerSession,
      shareWithAdmin: editClassShareWithAdmin,
    });

    const myClasses = getCoachClasses(currentCoachId, currentCoachEmail);
    setClasses(myClasses);
    setIsEditClassOpen(false);
    showToast(`Đã cập nhật thông tin lớp học!`);
  };

  const handleDeleteClass = async () => {
    if (!selectedClass) return;
    if (window.confirm(`Bạn có chắc chắn muốn xóa lớp học "${selectedClass.name}" không?`)) {
      await dataStore.deleteClass(selectedClass.id);
      const remainingClasses = getCoachClasses(currentCoachId, currentCoachEmail);
      setClasses(remainingClasses);
      setSelectedClassId(remainingClasses[0]?.id || "");
      refreshCoachStudents();
      setIsEditClassOpen(false);
      showToast(`Đã xóa lớp học!`);
    }
  };

  const handleRemoveStudentFromClass = async (student: StudentData) => {
    if (
      window.confirm(
        `Bạn có chắc chắn muốn bỏ học viên "${student.fullName}" khỏi lớp này không?\n(Hồ sơ học viên vẫn được giữ lại trong mục Hồ Sơ Học Viên)`
      )
    ) {
      await dataStore.deleteStudent(student.id, selectedClass.id);
      refreshCoachStudents();
      showToast(`Đã bỏ học viên ${student.fullName} khỏi lớp (hồ sơ vẫn được giữ lại)!`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast notification floating popup */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-md bg-slate-900 px-4 py-3 text-xs font-bold text-white shadow-xl border border-slate-700 animate-in fade-in slide-in-from-bottom-5">
          <CheckCircle2 className="h-4 w-4 text-brand-primary" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Banner Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900 sm:text-3xl">
            Lớp Học Của Tôi
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Quản lý hồ sơ học viên, ảnh đại diện, điểm danh và học phí.
          </p>
        </div>

        {/* Streamlined Top Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={openCreateClassModal}
            className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>Tạo Lớp Mới</span>
          </button>
          <button
            type="button"
            onClick={() => setIsBatchImportOpen(true)}
            className="flex items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            <span>Nhập từ Sheet</span>
          </button>
          <button
            onClick={() => setIsAddStudentOpen(true)}
            className="flex items-center gap-1.5 rounded bg-brand-primary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-primary-hover transition-colors"
          >
            <UserPlus className="h-4 w-4" />
            <span>Thêm Học Viên</span>
          </button>
        </div>
      </div>

      {classes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded border border-dashed border-slate-200 bg-white p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded bg-emerald-50 text-brand-primary">
            <GraduationCap className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Chào mừng Huấn luyện viên mới!
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            Tài khoản của bạn đã được kích hoạt thành công và hoàn toàn sạch sẽ, không có bất kỳ dữ liệu mẫu hay học sinh ảo nào. Hãy bắt đầu bằng cách tạo lớp học đầu tiên của bạn để quản lý học sinh và cơ sở.
          </p>
          <button
            type="button"
            onClick={openCreateClassModal}
            className="mt-5 flex items-center gap-2 rounded bg-brand-primary px-5 py-2.5 text-xs font-semibold text-white hover:bg-brand-primary-hover transition-all"
          >
            <Plus className="h-4 w-4" />
            <span>Tạo Lớp Học Đầu Tiên</span>
          </button>
        </div>
      ) : (
        <>
          {/* Class Selector Carousel Cards */}
          <div className="flex gap-2.5 overflow-x-auto pb-2 -mx-1 px-1 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:overflow-visible">
            {classes.map((cls) => {
              const isSelected = cls.id === selectedClass?.id;
              const isPrivate = cls.branchId === "branch-private" || cls.shareWithAdmin === false;
              const branchDisplayName = getClassBranchName(cls) || "Cơ sở Hà Nội";
              const studentCount = dataStore.students.filter((s) => s.status !== "DELETED" && s.classIds.includes(cls.id)).length;

              return (
                <div
                  key={cls.id}
                  onClick={() => setSelectedClassId(cls.id)}
                  className={`cursor-pointer rounded p-3.5 transition-all duration-200 min-w-[240px] sm:min-w-0 flex-shrink-0 sm:flex-shrink ${
                    isSelected
                      ? "bg-white ring-1 ring-brand-primary border border-brand-primary/40"
                      : "bg-white hover:border-slate-300 border border-slate-100"
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          cls.level === "Đội tuyển"
                            ? "bg-purple-100 text-purple-700"
                            : cls.level === "Nâng cao"
                            ? "bg-blue-100 text-blue-700"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {cls.level}
                      </span>
                      {isPrivate && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                          🔒 Lớp riêng
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-semibold text-slate-500">
                      {studentCount} Học viên
                    </span>
                  </div>

                  <h3 className="mt-2 text-xs font-bold text-slate-900 line-clamp-1">
                    {cls.name}
                  </h3>

                  <div className="mt-2 space-y-1 text-xs text-slate-600">
                    <div className="flex items-center gap-1.5 truncate">
                      <MapPin className="h-3.5 w-3.5 text-slate-400 flex-shrink-0" />
                      <span className="truncate">{branchDisplayName}</span>
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      <Clock className="h-3.5 w-3.5 text-slate-400 flex-shrink-0" />
                      <span className="truncate">{cls.schedule}</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-semibold text-brand-primary">
                      <DollarSign className="h-3.5 w-3.5 flex-shrink-0" />
                      <span>{formatCurrencyVND(cls.feePerSession)} / buổi</span>
                    </div>
                  </div>

                  {/* Action buttons directly on each class card */}
                  <div
                    className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-3 gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openEditClassModal(cls)}
                      className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-white py-1 px-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                      title="Sửa thông tin lớp học này"
                    >
                      <Edit2 className="h-3 w-3 text-slate-500" />
                      <span>Sửa</span>
                    </button>

                    <Link
                      href={`/coach/attendance?classId=${cls.id}`}
                      className="flex items-center justify-center gap-1 rounded bg-brand-primary py-1 px-1.5 text-[11px] font-semibold text-white hover:bg-brand-primary-hover transition-all text-center"
                      title="Điểm danh buổi học"
                    >
                      <Calendar className="h-3 w-3" />
                      <span>Điểm Danh</span>
                    </Link>

                    <Link
                      href={`/coach/invoices?classId=${cls.id}`}
                      className="flex items-center justify-center gap-1 rounded bg-brand-secondary py-1 px-1.5 text-[11px] font-semibold text-white hover:bg-brand-secondary-hover transition-all text-center"
                      title="Tổng kết học phí"
                    >
                      <DollarSign className="h-3 w-3" />
                      <span>Học Phí</span>
                    </Link>
                  </div>

                  {isSelected && (
                    <div className="mt-2 text-center text-[10px] font-bold text-brand-primary bg-emerald-50 py-0.5 rounded">
                      ✓ Đang xem danh sách
                    </div>
                  )}
                </div>
              );
            })}
          </div>

      {/* Student List in Selected Class */}
      <div className="rounded bg-white border border-slate-100 overflow-hidden">
        {/* Table Top Controls & Tips */}
        <div className="border-b border-slate-100 p-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900">
                  Danh Sách Học Viên ({classStudents.length})
                </h3>
                <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-brand-primary">
                  Lớp {selectedClass?.name} ({selectedClass?.level})
                </span>
                {(selectedClass?.shareWithAdmin === false || selectedClass?.branchId === "branch-private") && (
                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200">
                    🔒 Lớp riêng (HLV)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {getClassBranchName(selectedClass) || "Cơ sở"} • {selectedClass?.schedule} • Đơn giá:{" "}
                <span className="font-semibold text-slate-800">
                  {formatCurrencyVND(selectedClass?.feePerSession || 150000)}/buổi
                </span>
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Nhấp chuột phải vào bất kỳ học viên nào để mở menu thao tác nhanh. Nhấp đúp vào dòng để sửa trực tiếp.
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo tên, SĐT phụ huynh..."
                className="w-full rounded border border-slate-200 bg-slate-50/60 py-1.5 pl-8 pr-3 text-xs focus:border-brand-primary focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Quick Tip Banner */}
          <div className="mt-2.5 flex items-center gap-1.5 rounded bg-emerald-50/60 p-2 text-[11px] font-medium text-emerald-900">
            <Sparkles className="h-3.5 w-3.5 text-brand-primary flex-shrink-0" />
            <span>
              <strong>Thao tác tinh gọn:</strong> Click vào ảnh đại diện để xem Hồ sơ & tải ảnh mới. Nhấp chuột phải (hoặc bấm nút ···) để mở menu thao tác nhanh.
            </span>
          </div>
        </div>

        {/* Mobile Student Cards List (< sm) */}
        <div className="block sm:hidden divide-y divide-slate-100">
          {classStudents.map((std, idx) => {
            const avatarUrl = std.avatar || getStudentAvatarUrl(std.avatar, std.fullName, idx);
            const isEditing = inlineEditingId === std.id;

            if (isEditing) {
              return (
                <div key={std.id} className="p-3.5 bg-amber-50/80 border-l-4 border-brand-primary space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-800">{std.code}</span>
                    <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">Đang sửa</span>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600">Họ và tên</label>
                    <input
                      type="text"
                      value={inlineForm.fullName}
                      onChange={(e) => setInlineForm({ ...inlineForm, fullName: e.target.value })}
                      className="w-full mt-0.5 rounded-lg border border-brand-primary bg-white px-2 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-600">Năm sinh</label>
                      <input
                        type="number"
                        value={inlineForm.birthYear}
                        onChange={(e) => setInlineForm({ ...inlineForm, birthYear: Number(e.target.value) })}
                        className="w-full mt-0.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-600">SĐT Phụ huynh</label>
                      <input
                        type="tel"
                        value={inlineForm.parentPhone}
                        onChange={(e) => setInlineForm({ ...inlineForm, parentPhone: e.target.value })}
                        className="w-full mt-0.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleCancelInlineEdit}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-600"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveInlineEdit(std.id)}
                      className="px-3 py-1.5 rounded-lg bg-brand-primary text-xs font-bold text-white shadow-sm"
                    >
                      Lưu
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={std.id}
                onContextMenu={(e) => handleContextMenu(e, std)}
                onClick={() => handleOpenProfile(std)}
                className="p-3.5 bg-white hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative h-11 w-11 flex-shrink-0">
                      <img
                        src={avatarUrl}
                        alt={std.fullName}
                        className="h-full w-full rounded object-cover ring-1 ring-slate-200 shadow-xs"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h4 className="text-xs font-bold text-slate-900 truncate">{std.fullName}</h4>
                        <span className="font-mono text-[10px] text-slate-400 font-semibold flex-shrink-0">
                          {std.code}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {std.birthYear ? `Năm sinh: ${std.birthYear}` : "Năm sinh: —"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => handleStartInlineEdit(std)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-brand-primary hover:text-white transition-colors"
                      title="Sửa nhanh"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleMoreButtonClick(e, std)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 transition-colors"
                      title="Tùy chọn khác"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between border-t border-slate-50 pt-2 text-[11px]">
                  <a
                    href={`tel:${std.parentPhone}`}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-1 font-mono font-bold text-brand-primary bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200"
                  >
                    <Phone className="h-3 w-3" />
                    <span>{std.parentPhone}</span>
                  </a>
                  <span className="font-bold text-slate-700">
                    {formatCurrencyVND(std.customFeePerSession ?? selectedClass.feePerSession)}/buổi
                  </span>
                </div>
              </div>
            );
          })}

          {classStudents.length === 0 && (
            <div className="p-8 text-center text-slate-400 text-xs">
              <Users className="h-8 w-8 mx-auto mb-2 text-slate-300" />
              Chưa có học viên nào trong lớp.
            </div>
          )}
        </div>

        {/* Desktop Table (sm and up) */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Mã HV</th>
                <th className="px-4 py-3">Học Viên</th>
                <th className="px-4 py-3">Năm Sinh</th>
                <th className="px-4 py-3">Số Điện Thoại</th>
                <th className="px-4 py-3">Học Phí / Buổi</th>
                <th className="px-4 py-3">Ghi Chú HLV</th>
                <th className="px-4 py-3 text-center">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {classStudents.map((std, idx) => {
                const isEditing = inlineEditingId === std.id;
                const avatarUrl = std.avatar || getStudentAvatarUrl(std.avatar, std.fullName, idx);

                if (isEditing) {
                  /* Inline Editing Row */
                  return (
                    <tr
                      key={std.id}
                      className="bg-amber-50/60 border-2 border-brand-primary transition-all animate-fade-in"
                    >
                      <td className="px-4 py-2 font-mono font-bold text-slate-700">
                        {std.code}
                      </td>

                      {/* Name input */}
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          required
                          value={inlineForm.fullName}
                          onChange={(e) =>
                            setInlineForm({ ...inlineForm, fullName: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveInlineEdit(std.id);
                            if (e.key === "Escape") handleCancelInlineEdit();
                          }}
                          placeholder="Họ và tên..."
                          className="w-full rounded-lg border border-brand-primary bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:outline-none"
                        />
                      </td>

                      {/* Birth Year input */}
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          value={inlineForm.birthYear}
                          onChange={(e) =>
                            setInlineForm({ ...inlineForm, birthYear: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveInlineEdit(std.id);
                            if (e.key === "Escape") handleCancelInlineEdit();
                          }}
                          placeholder="Trống"
                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs focus:border-brand-primary focus:outline-none"
                        />
                      </td>

                      {/* Parent Phone input */}
                      <td className="px-3 py-2">
                        <input
                          type="tel"
                          value={inlineForm.parentPhone}
                          onChange={(e) =>
                            setInlineForm({ ...inlineForm, parentPhone: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveInlineEdit(std.id);
                            if (e.key === "Escape") handleCancelInlineEdit();
                          }}
                          placeholder="0912..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-mono focus:border-brand-primary focus:outline-none"
                        />
                      </td>

                      {/* Custom Fee input */}
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          value={inlineForm.customFee}
                          onChange={(e) =>
                            setInlineForm({ ...inlineForm, customFee: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveInlineEdit(std.id);
                            if (e.key === "Escape") handleCancelInlineEdit();
                          }}
                          placeholder="Giá riêng..."
                          className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold focus:border-brand-primary focus:outline-none"
                        />
                      </td>

                      {/* Notes input */}
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={inlineForm.notes}
                          onChange={(e) =>
                            setInlineForm({ ...inlineForm, notes: e.target.value })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveInlineEdit(std.id);
                            if (e.key === "Escape") handleCancelInlineEdit();
                          }}
                          placeholder="Ghi chú HLV..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs focus:border-brand-primary focus:outline-none"
                        />
                      </td>

                      {/* Action buttons on inline edit */}
                      <td className="px-3 py-2 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSaveInlineEdit(std.id)}
                            title="Lưu (Enter)"
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 transition-colors"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelInlineEdit}
                            title="Hủy bỏ (Esc)"
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-200 text-slate-600 hover:bg-slate-300 transition-colors"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                /* Standard Student Row */
                return (
                  <tr
                    key={std.id}
                    onContextMenu={(e) => handleContextMenu(e, std)}
                    onDoubleClick={() => handleStartInlineEdit(std)}
                    className="hover:bg-slate-50/90 transition-colors group cursor-default select-none"
                  >
                    {/* Mã học viên */}
                    <td className="px-4 py-3 font-mono font-bold text-slate-700">
                      {std.code}
                    </td>

                    {/* Avatar + Họ và tên (Click to open Profile Modal) */}
                    <td className="px-4 py-3">
                      <div
                        onClick={() => handleOpenProfile(std)}
                        className="flex items-center gap-2.5 cursor-pointer group-hover:text-brand-primary"
                        title="Click để xem & chỉnh sửa hồ sơ học viên"
                      >
                        <div className="relative h-9 w-9 rounded overflow-hidden bg-slate-100 ring-1 ring-slate-200 group-hover:ring-brand-primary transition-all flex-shrink-0">
                          <img
                            src={avatarUrl}
                            alt={std.fullName}
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 group-hover:text-brand-primary transition-colors">
                            {std.fullName}
                          </p>
                        </div>
                      </div>
                    </td>

                    {/* Năm sinh & Tuổi */}
                    <td className="px-4 py-3 text-slate-600">
                      {std.birthYear
                        ? `${std.birthYear} (${new Date().getFullYear() - std.birthYear} tuổi)`
                        : "—"}
                    </td>

                    {/* Số điện thoại */}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-mono text-slate-700">
                        <span>{std.parentPhone}</span>
                        <a
                          href={`tel:${std.parentPhone}`}
                          title="Gọi cho phụ huynh"
                          className="opacity-0 group-hover:opacity-100 flex h-5 w-5 items-center justify-center rounded bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-all"
                        >
                          <Phone className="h-3 w-3" />
                        </a>
                      </div>
                    </td>

                    {/* Học phí / Buổi */}
                    <td className="px-4 py-3">
                      {std.customFeePerSession !== undefined && std.customFeePerSession !== null ? (
                        <div>
                          <span className="font-bold text-slate-900">
                            {formatCurrencyVND(std.customFeePerSession)}
                          </span>
                          <span className="ml-1 rounded bg-amber-50 px-1.5 py-0.2 text-[9px] font-bold text-amber-700 border border-amber-200">
                            Giá riêng
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-600 font-medium">
                          {formatCurrencyVND(selectedClass?.feePerSession || 150000)}
                        </span>
                      )}
                    </td>

                    {/* Ghi chú */}
                    <td className="px-4 py-3 text-slate-500 italic max-w-[150px] truncate">
                      {std.notes || "—"}
                    </td>

                    {/* 1 Nút bấm tinh gọn duy nhất "..." mở Context Menu */}
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={(e) => handleMoreButtonClick(e, std)}
                        title="Tùy chọn khác (Chuột phải)"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 transition-colors"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {classStudents.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <Users className="h-8 w-8 text-slate-300 mb-2" />
                      <p className="text-xs font-bold text-slate-700">Lớp học này chưa có học viên nào</p>
                      <p className="text-[11px] text-slate-400 mt-1">Bấm "Thêm Học Viên" hoặc "Nhập Từ Sheet" để ghi danh học sinh thực tế vào lớp.</p>
                      <div className="flex items-center gap-2 mt-3">
                        <button
                          type="button"
                          onClick={() => setIsAddStudentOpen(true)}
                          className="flex items-center gap-1.5 rounded bg-brand-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          <span>Thêm Học Viên</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsBatchImportOpen(true)}
                          className="flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          <span>Nhập Từ Sheet</span>
                        </button>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )}

      {/* Custom Context Menu on Right Click or "..." trigger */}
      <StudentContextMenu
        student={contextMenuStudent}
        position={contextMenuPos}
        isOpen={isContextMenuOpen}
        onClose={() => setIsContextMenuOpen(false)}
        onViewProfile={handleOpenProfile}
        onStartInlineEdit={handleStartInlineEdit}
        onChangeAvatar={handleOpenProfile}
        onSetCustomFee={handleSetCustomFee}
        onRemoveFromClass={handleRemoveStudentFromClass}
      />

      {/* Student Profile Modal with Real Image Upload */}
      <StudentProfileModal
        student={profileStudent}
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        onUpdate={handleStudentUpdated}
        currentClass={selectedClass}
      />

      {/* Modal: Thêm Học Viên */}
      {isAddStudentOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-sm animate-fade-in overflow-y-auto">
          <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl border border-slate-100 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Thêm Học Viên Vào Lớp {selectedClass?.name}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Chọn học viên đã có trong các lớp của bạn hoặc tạo mới học viên
                </p>
              </div>
              <button
                onClick={() => {
                  setIsAddStudentOpen(false);
                  setSessionAddedCount(0);
                }}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Dual / Triple Tabs Switcher */}
            <div className="mt-4 grid grid-cols-3 gap-1.5 rounded bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setAddStudentTab("EXISTING")}
                className={`flex items-center justify-center gap-1.5 rounded py-1.5 transition-all ${
                  addStudentTab === "EXISTING"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Users className="h-3.5 w-3.5 text-brand-primary" />
                <span>Có Sẵn ({availableExistingStudents.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setAddStudentTab("NEW")}
                className={`flex items-center justify-center gap-1.5 rounded py-1.5 transition-all ${
                  addStudentTab === "NEW"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <UserPlus className="h-3.5 w-3.5 text-brand-secondary" />
                <span>Tạo Mới</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsAddStudentOpen(false);
                  setIsBatchImportOpen(true);
                }}
                className="flex items-center justify-center gap-1.5 rounded-lg py-2 transition-all text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                <span>Nhập Từ Sheet</span>
              </button>
            </div>

            {/* TAB 1: Ghi danh học viên đã có sẵn trong CLB */}
            {addStudentTab === "EXISTING" ? (
              <div className="mt-4 space-y-3">
                <div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={existingSearch}
                      onChange={(e) => setExistingSearch(e.target.value)}
                      placeholder="Tìm theo tên học sinh, mã HS, SĐT phụ huynh..."
                      className="w-full rounded border border-slate-200 pl-9 pr-3 py-2 text-xs focus:border-brand-primary focus:outline-none bg-slate-50 focus:bg-white"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    💡 Học sinh tham gia nhiều lớp sẽ dùng chung 1 hồ sơ học viên và thông tin phụ huynh, không bị trùng lặp.
                  </p>
                </div>

                <div className="max-h-64 overflow-y-auto space-y-2 pr-1 divide-y divide-slate-100">
                  {availableExistingStudents
                    .filter(
                      (s) =>
                        s.fullName.toLowerCase().includes(existingSearch.toLowerCase()) ||
                        s.code.toLowerCase().includes(existingSearch.toLowerCase()) ||
                        s.parentPhone.includes(existingSearch)
                    )
                    .map((std, idx) => {
                      const enrolledOtherClasses = classes.filter((c) =>
                        std.classIds.includes(c.id)
                      );

                      return (
                        <div
                          key={std.id}
                          className="pt-2 flex items-center justify-between gap-2.5 p-2 rounded hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={getStudentAvatarUrl(std.avatar, std.fullName, idx)}
                              alt={std.fullName}
                              className="h-9 w-9 rounded object-cover ring-1 ring-slate-200 flex-shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {std.fullName}
                                </span>
                                <span className="font-mono text-[10px] text-slate-400">
                                  ({std.code})
                                </span>
                                </div>
                                <p className="text-[11px] text-slate-500 truncate">
                                  SĐT: {std.parentPhone}
                                </p>
                                {enrolledOtherClasses.length > 0 && (
                                  <p className="text-[10px] text-brand-primary font-medium truncate">
                                    Đang học: {enrolledOtherClasses.map((c) => c.name).join(", ")}
                                  </p>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleEnrollExisting(std.id)}
                              className="flex-shrink-0 flex items-center gap-1 rounded bg-brand-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-primary-hover active:scale-95 shadow-xs transition-all"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Thêm Vào Lớp</span>
                            </button>
                          </div>
                        );
                      })}

                    {availableExistingStudents.length === 0 && (
                      <div className="py-8 text-center text-xs text-slate-500">
                        Tất cả học viên của bạn đã được ghi danh vào lớp này.
                      </div>
                    )}
                  </div>

                  {/* Thanh thông báo & Nút Đóng bảng tự thao tác */}
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                    <div className="text-xs">
                      {sessionAddedCount > 0 ? (
                        <span className="font-bold text-emerald-700 flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Đã thêm {sessionAddedCount} học viên vào lớp
                        </span>
                      ) : (
                        <span className="text-slate-400 font-medium">
                          Bấm "+ Thêm Vào Lớp" bao nhiêu học viên tùy ý
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddStudentOpen(false);
                        setSessionAddedCount(0);
                      }}
                      className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-all shadow-sm"
                    >
                      Hoàn Tất & Đóng Bảng
                    </button>
                  </div>
                </div>
              ) : (
                /* TAB 2: Tạo học viên mới tinh */
                <form onSubmit={handleCreateStudent} className="mt-4 space-y-3 text-xs">
                  <div>
                    <label className="font-semibold text-slate-700">Họ và tên học viên mới *</label>
                    <input
                      type="text"
                      required
                      value={newStudentName}
                      onChange={(e) => setNewStudentName(e.target.value)}
                      placeholder="VD: Nguyễn Tuấn Anh"
                      className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700">Năm sinh</label>
                    <input
                      type="number"
                      value={newStudentBirthYear}
                      onChange={(e) => setNewStudentBirthYear(e.target.value)}
                      placeholder="Để trống"
                      className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700">Số điện thoại phụ huynh (Không bắt buộc)</label>
                    <input
                      type="tel"
                      value={newParentPhone}
                      onChange={(e) => setNewParentPhone(e.target.value)}
                      placeholder="VD: 0912.345.678 (không bắt buộc)"
                      className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none font-mono"
                    />
                    {newParentPhone.trim().length >= 8 &&
                      students.some((s) => s.status !== "DELETED" && s.parentPhone.includes(newParentPhone.trim())) && (
                        <div className="mt-1.5 rounded bg-amber-50 p-2 text-[11px] text-amber-800 border border-amber-200 flex items-center justify-between">
                          <span>
                            ℹ️ Phát hiện SĐT này đã có trong danh sách học viên của bạn.
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setExistingSearch(newParentPhone.trim());
                              setAddStudentTab("EXISTING");
                            }}
                            className="font-semibold text-brand-primary underline ml-1"
                          >
                            Chọn học viên sẵn có
                          </button>
                        </div>
                      )}
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700">
                      Đơn giá học phí riêng (để trống nếu dùng giá lớp)
                    </label>
                    <input
                      type="number"
                      value={newCustomFee}
                      onChange={(e) => setNewCustomFee(e.target.value)}
                      placeholder={`Mặc định: ${formatCurrencyVND(selectedClass?.feePerSession || 150000)}/buổi`}
                      className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none font-bold"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700">Ghi chú của HLV</label>
                    <input
                      type="text"
                      value={newStudentNotes}
                      onChange={(e) => setNewStudentNotes(e.target.value)}
                      placeholder="VD: Mới vào học, rất hào hứng..."
                      className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                    />
                  </div>

                  <div className="mt-4 flex justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setIsAddStudentOpen(false)}
                      className="rounded border border-slate-200 px-3.5 py-1.5 font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="rounded bg-brand-primary px-4 py-1.5 font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                    >
                      Tạo & Thêm Vào Lớp
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

      {/* Modal: Tạo Lớp Mới */}
      {isCreateClassOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl border border-slate-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Tạo Lớp Học Mới</h3>
              <button
                onClick={() => setIsCreateClassOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateClass} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700">Tên lớp học *</label>
                <input
                  type="text"
                  required
                  value={newClassName}
                  onChange={(e) => setNewClassName(e.target.value)}
                  placeholder="VD: Cờ vua Cơ Bản - K09"
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700">Trình độ</label>
                  <select
                    value={newClassLevel}
                    onChange={(e) => setNewClassLevel(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                  >
                    <option value="Nhập môn">Nhập môn</option>
                    <option value="Cơ bản">Cơ bản</option>
                    <option value="Nâng cao">Nâng cao</option>
                    <option value="Đội tuyển">Đội tuyển</option>
                    <option value="Tùy chỉnh">Tùy chỉnh</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Cơ sở đào tạo / Loại lớp</label>
                  <select
                    value={newClassBranch}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewClassBranch(val);
                      if (val === "branch-private" || val === "CUSTOM") {
                        setNewClassShareWithAdmin(false);
                      } else {
                        setNewClassShareWithAdmin(true);
                      }
                    }}
                    className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                  >
                    <optgroup label="🌟 Lớp riêng của Huấn luyện viên">
                      <option value="branch-private">
                        🔒 Lớp riêng của HLV (Dạy kèm / Gia sư / Online)
                      </option>
                      <option value="CUSTOM">
                        ✏️ Tùy chọn khác (Tự nhập cơ sở / địa điểm riêng)...
                      </option>
                    </optgroup>
                    <optgroup label="🏢 Các cơ sở CLB Kiện Tướng Tương Lai">
                      {dataStore.branches
                        .filter((b) => b.id !== "branch-private")
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>
              </div>

              {newClassBranch === "CUSTOM" && (
                <div className="rounded border border-amber-200 bg-amber-50/50 p-2.5">
                  <label className="font-semibold text-amber-900">Nhập tên cơ sở / địa điểm lớp riêng *</label>
                  <input
                    type="text"
                    required
                    value={newClassCustomBranch}
                    onChange={(e) => setNewClassCustomBranch(e.target.value)}
                    placeholder="VD: Dạy kèm tại nhà học sinh Cún, Học Online qua Zoom..."
                    className="mt-1 w-full rounded border border-amber-300 bg-white p-2 focus:border-brand-primary focus:outline-none text-xs"
                  />
                  <p className="mt-1 text-[11px] text-amber-700">
                    💡 Địa điểm này sẽ được hiển thị riêng trên thẻ lớp học và báo cáo của bạn.
                  </p>
                </div>
              )}

              {newClassLevel === "Tùy chỉnh" && (
                <div>
                  <label className="font-semibold text-slate-700">Nhập tên trình độ tùy chỉnh *</label>
                  <input
                    type="text"
                    required
                    value={newClassCustomLevel}
                    onChange={(e) => setNewClassCustomLevel(e.target.value)}
                    placeholder="VD: Thi đấu cấp quận, Master U10..."
                    className="mt-1 w-full rounded border border-brand-primary p-2 focus:outline-none text-xs"
                  />
                </div>
              )}

              <div>
                <label className="font-semibold text-slate-700">Lịch học</label>
                <input
                  type="text"
                  required
                  value={newClassSchedule}
                  onChange={(e) => setNewClassSchedule(e.target.value)}
                  placeholder="VD: Thứ 4 & Thứ 7 (18:00 - 19:30)"
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">Đơn giá học phí / 1 buổi (VNĐ)</label>
                <input
                  type="number"
                  step="10000"
                  required
                  value={newClassFee}
                  onChange={(e) => setNewClassFee(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none font-bold text-brand-primary"
                />
              </div>

              {/* Share with Admin Checkbox */}
              <div className="rounded border border-slate-100 bg-slate-50 p-2.5">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={newClassShareWithAdmin}
                    onChange={(e) => setNewClassShareWithAdmin(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
                  />
                  <span>Chia sẻ quyền quản lý và xem với Ban Quản Trị (Admin)</span>
                </label>
                <p className="mt-1 text-[11px] text-slate-500 pl-6">
                  {newClassShareWithAdmin
                    ? "Admin có thể xem thông tin lớp, học viên và báo cáo học phí của lớp này."
                    : "🔒 Lớp riêng tư: Admin sẽ không nhìn thấy lớp này trong danh sách hay báo cáo của Admin."}
                </p>
              </div>

              <div className="mt-4 flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsCreateClassOpen(false)}
                  className="rounded border border-slate-200 px-3.5 py-1.5 font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded bg-brand-primary px-4 py-1.5 font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                >
                  Tạo Lớp
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Sửa Thông Tin Lớp */}
      {isEditClassOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl border border-slate-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Sửa Thông Tin Lớp Học</h3>
              <button
                onClick={() => setIsEditClassOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateClass} className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-700">Tên lớp học *</label>
                <input
                  type="text"
                  required
                  value={editClassName}
                  onChange={(e) => setEditClassName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700">Trình độ</label>
                  <select
                    value={editClassLevel}
                    onChange={(e) => setEditClassLevel(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                  >
                    <option value="Nhập môn">Nhập môn</option>
                    <option value="Cơ bản">Cơ bản</option>
                    <option value="Nâng cao">Nâng cao</option>
                    <option value="Đội tuyển">Đội tuyển</option>
                    <option value="Tùy chỉnh">Tùy chỉnh</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700">Cơ sở đào tạo / Loại lớp</label>
                  <select
                    value={editClassBranch}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditClassBranch(val);
                      if (val === "branch-private" || val === "CUSTOM") {
                        setEditClassShareWithAdmin(false);
                      } else {
                        setEditClassShareWithAdmin(true);
                      }
                    }}
                    className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                  >
                    <optgroup label="🌟 Lớp riêng của Huấn luyện viên">
                      <option value="branch-private">
                        🔒 Lớp riêng của HLV (Dạy kèm / Gia sư / Online)
                      </option>
                      <option value="CUSTOM">
                        ✏️ Tùy chọn khác (Tự nhập cơ sở / địa điểm riêng)...
                      </option>
                    </optgroup>
                    <optgroup label="🏢 Các cơ sở CLB Kiện Tướng Tương Lai">
                      {dataStore.branches
                        .filter((b) => b.id !== "branch-private")
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>
              </div>

              {editClassBranch === "CUSTOM" && (
                <div className="rounded border border-amber-200 bg-amber-50/50 p-2.5">
                  <label className="font-semibold text-amber-900">Nhập tên cơ sở / địa điểm lớp riêng *</label>
                  <input
                    type="text"
                    required
                    value={editClassCustomBranch}
                    onChange={(e) => setEditClassCustomBranch(e.target.value)}
                    placeholder="VD: Dạy kèm tại nhà học sinh Cún, Học Online qua Zoom..."
                    className="mt-1 w-full rounded border border-amber-300 bg-white p-2 focus:border-brand-primary focus:outline-none text-xs"
                  />
                  <p className="mt-1 text-[11px] text-amber-700">
                    💡 Địa điểm này sẽ được hiển thị riêng trên thẻ lớp học và báo cáo của bạn.
                  </p>
                </div>
              )}

              {editClassLevel === "Tùy chỉnh" && (
                <div>
                  <label className="font-semibold text-slate-700">Nhập tên trình độ tùy chỉnh *</label>
                  <input
                    type="text"
                    required
                    value={editClassCustomLevel}
                    onChange={(e) => setEditClassCustomLevel(e.target.value)}
                    placeholder="VD: Thi đấu cấp quận, Master U10..."
                    className="mt-1 w-full rounded border border-brand-primary p-2 focus:outline-none text-xs"
                  />
                </div>
              )}

              <div>
                <label className="font-semibold text-slate-700">Lịch học</label>
                <input
                  type="text"
                  required
                  value={editClassSchedule}
                  onChange={(e) => setEditClassSchedule(e.target.value)}
                  placeholder="VD: Thứ 3 & Thứ 6 (18:00 - 19:30)"
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700">Đơn giá học phí / 1 buổi (VNĐ)</label>
                <input
                  type="number"
                  step="10000"
                  required
                  value={editClassFee}
                  onChange={(e) => setEditClassFee(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-200 p-2 focus:border-brand-primary focus:outline-none font-bold text-brand-primary"
                />
              </div>

              {/* Share with Admin Checkbox */}
              <div className="rounded border border-slate-100 bg-slate-50 p-2.5">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={editClassShareWithAdmin}
                    onChange={(e) => setEditClassShareWithAdmin(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary"
                  />
                  <span>Chia sẻ quyền quản lý và xem với Ban Quản Trị (Admin)</span>
                </label>
                <p className="mt-1 text-[11px] text-slate-500 pl-6">
                  {editClassShareWithAdmin
                    ? "Admin có thể xem thông tin lớp, học viên và báo cáo học phí của lớp này."
                    : "🔒 Lớp riêng tư: Admin sẽ không nhìn thấy lớp này trong danh sách hay báo cáo của Admin."}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleDeleteClass}
                  className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-600 hover:bg-rose-100 flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Xóa Lớp Này</span>
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditClassOpen(false)}
                    className="rounded border border-slate-200 px-3.5 py-1.5 font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-brand-primary px-4 py-1.5 font-semibold text-white hover:bg-brand-primary-hover transition-colors"
                  >
                    Lưu Thay Đổi
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch Import From Sheet Modal */}
      <BatchImportStudentsModal
        isOpen={isBatchImportOpen}
        onClose={() => setIsBatchImportOpen(false)}
        availableClasses={classes}
        existingStudents={students}
        coachId={currentCoachId}
        initialClassId={selectedClass?.id}
        onImportSuccess={(count) => {
          refreshCoachStudents();
          showToast(`Đã thêm thành công ${count} học viên vào lớp ${selectedClass?.name || ""}!`);
        }}
      />
    </div>
  );
}
