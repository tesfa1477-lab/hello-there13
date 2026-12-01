import { useMemo, useState } from "react";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDb } from "@/stores/db";
import { useCurrentUser } from "@/hooks/use-session";
import { useQuickDone, type Quick } from "@/components/quick/quick";
import { PageHeader } from "@/components/common/PageHeader";
import { RequirePerm } from "@/components/common/RequirePerm";
import { Fab } from "@/components/common/Fab";
import { Field } from "@/components/common/Field";
import { LevelPick } from "@/components/common/LevelPick";
import { Editor, Pick, Records, Text, selectClass } from "@/components/finance/ModuleUi";
import { Dialog, SafeDialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter, safeDialog } from "@/components/common/AdaptiveDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { inLevel } from "@/lib/rules/classes";
import { assignedClassesForTeacher, assignedLessonsForTeacher, COURSEWORK_MAX, EXAM_MAX, finalScore, rankSubject, searchRoster, teacherSubjects, validScore } from "@/lib/rules/education";
import { submitOrQueue } from "@/lib/sync-queue";
import type { Assessment, AssessmentItem } from "@/types/models";
import { t } from "@/i18n";

const e = t.phase2.education;

type ItemDraft = { id: string; label: string; score: string; max: string };
type ScoreDraft = { studentId: string; subject: string; mode: "standard" | "custom"; coursework: string; exam: string; items: ItemDraft[] };

const newItem = (n: number, max = "10"): ItemDraft => ({ id: crypto.randomUUID(), label: `${e.itemDefault} ${n}`, score: "", max });
const blank = (subject = ""): ScoreDraft => ({ studentId: "", subject, mode: "custom", coursework: "", exam: "", items: [newItem(1)] });
const fromAssessment = (a: Assessment): Pick<ScoreDraft, "mode" | "coursework" | "exam" | "items"> => a.items?.length
  ? { mode: "custom", coursework: "", exam: "", items: a.items.map((i) => ({ id: i.id, label: i.label, score: String(i.score), max: String(i.max) })) }
  : { mode: "standard", coursework: String(a.coursework), exam: String(a.exam), items: [newItem(1)] };

export function TeacherWorkspace({ quick }: { quick?: Quick | undefined } = {}) {
  return <RequirePerm perm="education.view"><TeacherScores quick={quick} /></RequirePerm>;
}

function TeacherScores({ quick }: { quick?: Quick | undefined }) {
  const db = useDb();
  const user = useCurrentUser();
  const activeYear = db.academicYears.find((year) => year.status === "active") ?? db.academicYears[0];
  const assignedClasses = useMemo(
    () => user ? assignedClassesForTeacher(user, db.teachers, db.classes).filter((schoolClass) => !activeYear || schoolClass.academicYearId === activeYear.id) : [],
    [user, db.teachers, db.classes, activeYear],
  );
  const assignedLessons = useMemo(
    () => user ? assignedLessonsForTeacher(user, db.teachers, db.classes, db.lessonSchedules).filter((lesson) => lesson.academicYearId === activeYear?.id) : [],
    [user, db.teachers, db.classes, db.lessonSchedules, activeYear],
  );
  const [classId, setClassId] = useState("");
  const [levelId, setLevelId] = useState<string | undefined>(undefined);
  const [scoreEdit, setScoreEdit] = useState<ScoreDraft | null>(quick?.action === "scores" ? blank() : null);
  const [detailStudentId, setDetailStudentId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [listSearch, setListSearch] = useState("");
  const [busy, setBusy] = useState(false);
  useQuickDone(quick, !!scoreEdit);

  const effectiveClassId = assignedClasses.some((schoolClass) => schoolClass.id === classId) ? classId : assignedClasses[0]?.id ?? "";
  const className = (id: string, level?: string) => {
    const schoolClass = db.classes.find((candidate) => candidate.id === id);
    const levelName = schoolClass?.sublevels?.find((candidate) => candidate.id === level)?.name;
    return schoolClass ? `${schoolClass.name}${levelName ? ` — ${levelName}` : ""}` : "—";
  };
  const studentName = (id: string) => db.students.find((student) => student.id === id)?.fullName ?? "—";
  const subjects = useMemo(
    () => user && activeYear && effectiveClassId ? teacherSubjects(user, db.teachers, db.classes, db.lessonSchedules, effectiveClassId, activeYear.id, levelId) : [],
    [user, db.teachers, db.classes, db.lessonSchedules, effectiveClassId, activeYear, levelId],
  );
  const [rankSubjectSel, setRankSubjectSel] = useState("");
  const rankSubjectName = subjects.includes(rankSubjectSel) ? rankSubjectSel : subjects[0] ?? "";
  const roster = db.students.filter((student) => student.status === "active" && student.enrollments.some((enrollment) => enrollment.classId === effectiveClassId && enrollment.academicYearId === activeYear?.id && enrollment.status === "enrolled") && inLevel(student.level_id, levelId));
  const matches = searchRoster(roster, search);
  const ranked = useMemo(
    () => activeYear && effectiveClassId && rankSubjectName ? rankSubject(db.assessments, effectiveClassId, activeYear.id, rankSubjectName, levelId) : [],
    [db.assessments, effectiveClassId, activeYear, levelId, rankSubjectName],
  );
  const listIds = new Set(searchRoster(roster, listSearch).map((student) => student.id));
  const closeDetail = () => { setDetailStudentId(null); setScoreEdit(null); };

  const items: AssessmentItem[] | undefined = scoreEdit?.mode === "custom"
    ? scoreEdit.items.map((i) => ({ id: i.id, label: i.label.trim(), score: Number(i.score), max: Number(i.max) }))
    : undefined;
  const scoreDraft = scoreEdit
    ? items
      ? { coursework: items.reduce((x, i) => x + (Number.isFinite(i.score) ? i.score : 0), 0), exam: 0, items }
      : { coursework: Number(scoreEdit.coursework), exam: Number(scoreEdit.exam) }
    : null;
  const valid = !!scoreDraft && (scoreEdit?.mode === "custom" ? scoreEdit.items.every((i) => i.score !== "" && i.max !== "") : !!scoreEdit?.coursework && !!scoreEdit.exam) && validScore(scoreDraft);

  const openScore = () => { setSearch(""); setDetailStudentId(null); setScoreEdit(blank(subjects[0] ?? "")); };
  const openDetail = (studentId: string) => {
    setSearch("");
    const existing = activeYear && effectiveClassId ? db.assessments.find((a) => a.studentId === studentId && a.classId === effectiveClassId && a.academicYearId === activeYear.id && a.subject === rankSubjectName && inLevel(a.level_id, levelId)) : undefined;
    setScoreEdit(existing ? { studentId, subject: existing.subject, ...fromAssessment(existing) } : { ...blank(rankSubjectName || subjects[0] || ""), studentId });
    setDetailStudentId(studentId);
  };
  const changeScoreSelection = (patch: Partial<Pick<ScoreDraft, "studentId" | "subject">>) => {
    if (!scoreEdit) return;
    const next = { ...scoreEdit, ...patch };
    const existing = db.assessments.find((assessment) => assessment.studentId === next.studentId && assessment.classId === effectiveClassId && assessment.academicYearId === activeYear?.id && assessment.subject === next.subject && inLevel(assessment.level_id, levelId));
    setScoreEdit(existing ? { ...next, ...fromAssessment(existing) } : { ...next, coursework: "", exam: "", items: scoreEdit.mode === "custom" ? scoreEdit.items.map((i) => ({ ...i, score: "" })) : scoreEdit.items });
  };
  const patchItem = (id: string, patch: Partial<ItemDraft>) => scoreEdit && setScoreEdit({ ...scoreEdit, items: scoreEdit.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const saveScore = async () => {
    if (!scoreEdit || !scoreDraft || !activeYear || busy) return;
    if (!scoreEdit.studentId || !scoreEdit.subject || !valid) { toast.error(scoreEdit.mode === "custom" ? e.customInvalid : e.scoreInvalid); return; }
    const student = db.students.find((candidate) => candidate.id === scoreEdit.studentId);
    const selectedLevel = levelId ?? student?.level_id;
    setBusy(true);
    try {
      const result = await submitOrQueue({ kind: "assessment_save", data: {
        coursework: scoreDraft.coursework,
        exam: scoreDraft.exam,
        ...(scoreDraft.items ? { items: scoreDraft.items } : {}),
        subject: scoreEdit.subject,
        studentId: scoreEdit.studentId,
        classId: effectiveClassId,
        academicYearId: activeYear.id,
        ...(selectedLevel ? { level_id: selectedLevel } : {}),
      } }, `${e.addScore} — ${studentName(scoreEdit.studentId)} — ${scoreEdit.subject}`);
      if (!result.ok) { toast.error(result.error); return; }
      toast.success(result.queued ? e.queued : e.saved);
      setScoreEdit(null);
      setDetailStudentId(null);
    } catch { toast.error(t.students.failed); } finally { setBusy(false); }
  };

  const studentOptions = (scoreEdit?.studentId && !matches.some((m) => m.id === scoreEdit.studentId)
    ? [...roster.filter((r) => r.id === scoreEdit.studentId), ...matches]
    : matches).map((student) => ({ id: student.id, name: `${student.fullName} · ${student.code}` }));

  const editor = scoreEdit && scoreDraft && !detailStudentId ? (
    <Editor title={`${db.assessments.some((a) => a.studentId === scoreEdit.studentId && a.subject === scoreEdit.subject && a.classId === effectiveClassId && a.academicYearId === activeYear?.id && inLevel(a.level_id, levelId)) ? e.editScore : e.addScore} · ${className(effectiveClassId, levelId)}`} close={() => { if (!busy) setScoreEdit(null); }} submit={saveScore} busy={busy}>
      {!assignedLessons.length && <p role="alert" className="rounded-xl bg-accent p-3 text-sm text-navy">{e.noAssignedClasses}</p>}
      <Field label={e.searchStudent} htmlFor="score-student-search"><Input id="score-student-search" type="search" className="tap min-h-11" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={e.searchStudent} /></Field>
      {search.trim() && !matches.length && <p className="text-sm text-muted-foreground">{e.noStudentMatch}</p>}
      <Pick label={e.student} value={scoreEdit.studentId} onChange={(studentId) => changeScoreSelection({ studentId })} options={studentOptions} />
      <Pick label={e.subject} value={scoreEdit.subject} onChange={(subject) => changeScoreSelection({ subject })} options={subjects.map((subject) => ({ id: subject, name: subject }))} />
      <Field label={e.scoreMode} htmlFor="score-mode"><select id="score-mode" className={selectClass} value={scoreEdit.mode} onChange={(event) => setScoreEdit({ ...scoreEdit, mode: event.target.value === "custom" ? "custom" : "standard" })}><option value="standard">{e.modeStandard}</option><option value="custom">{e.modeCustom}</option></select></Field>
      {scoreEdit.mode === "standard" ? <div className="grid gap-4 sm:grid-cols-2">
        <Text label={e.coursework} type="number" min={0} step="any" value={scoreEdit.coursework} onChange={(coursework) => setScoreEdit({ ...scoreEdit, coursework })} required />
        <Text label={e.exam} type="number" min={0} step="any" value={scoreEdit.exam} onChange={(exam) => setScoreEdit({ ...scoreEdit, exam })} required />
      </div> : <fieldset className="space-y-3" data-testid="score-items">
        <p className="text-sm text-muted-foreground">{e.customRule}</p>
        {scoreEdit.items.map((item, index) => <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto] sm:items-end">
          <Field label={e.itemLabel} htmlFor={`item-label-${item.id}`} className="col-span-2 sm:col-span-1"><Input id={`item-label-${item.id}`} className="tap min-h-11 min-w-0" value={item.label} onChange={(event) => patchItem(item.id, { label: event.target.value })} required /></Field>
          <Field label={e.itemScore} htmlFor={`item-score-${item.id}`}><Input id={`item-score-${item.id}`} type="number" min={0} step="any" className="tap min-h-11 min-w-0" value={item.score} onChange={(event) => patchItem(item.id, { score: event.target.value })} required /></Field>
          <Field label={e.itemMax} htmlFor={`item-max-${item.id}`}><Input id={`item-max-${item.id}`} type="number" min={1} step="any" className="tap min-h-11 min-w-0" value={item.max} onChange={(event) => patchItem(item.id, { max: event.target.value })} required /></Field>
          <Button type="button" variant="ghost" size="icon" className="tap self-end" aria-label={`${e.removeItem} ${index + 1}`} disabled={scoreEdit.items.length < 2} onClick={() => setScoreEdit({ ...scoreEdit, items: scoreEdit.items.filter((i) => i.id !== item.id) })}><Trash2 className="h-4 w-4" /></Button>
        </div>)}
        <Button type="button" variant="outline" className="tap min-h-11" onClick={() => setScoreEdit({ ...scoreEdit, items: [...scoreEdit.items, newItem(scoreEdit.items.length + 1)] })}><Plus className="h-4 w-4" />{e.addItem}</Button>
      </fieldset>}
      <p className={valid ? "rounded-xl bg-accent p-3 text-sm font-semibold text-navy" : "rounded-xl bg-destructive/10 p-3 text-sm text-destructive"}>
        {valid ? `${e.final}: ${finalScore(scoreDraft)}` : scoreEdit.mode === "custom" ? e.customInvalid : `${e.scoreInvalid} (${COURSEWORK_MAX} + ${EXAM_MAX})`}
      </p>
    </Editor>
  ) : null;

  const detailStudent = detailStudentId ? db.students.find((s) => s.id === detailStudentId) : undefined;
  const detailRows = detailStudent ? db.assessments
    .filter((a) => a.studentId === detailStudentId && a.classId === effectiveClassId && a.academicYearId === activeYear?.id && inLevel(a.level_id, levelId))
    .map((a) => ({ id: a.id, subject: a.subject, score: finalScore(a), items: a.items, coursework: a.coursework, exam: a.exam })) : [];
  const detailRank = ranked.find((row) => row.studentId === detailStudentId);

  const detail = detailStudent && scoreEdit && scoreDraft ? (
    <Dialog open onOpenChange={(v) => { if (!v) closeDetail(); }}>
      <SafeDialogContent data-testid="score-detail-dialog">
        <DialogHeader className={safeDialog.header}>
          <DialogTitle className="break-words [overflow-wrap:anywhere]">{detailStudent.fullName}</DialogTitle>
          <DialogDescription>{`${className(effectiveClassId, levelId)} · ${rankSubjectName}`}</DialogDescription>
        </DialogHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (!busy) void saveScore(); }}>
          <DialogBody className="space-y-4">
            {detailRows.length > 0 && (
              <div className="rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead><tr><th className="p-2 text-xs font-semibold">{e.subject}</th><th className="p-2 text-xs font-semibold">{e.final}</th></tr></thead>
                  <tbody>
                    {detailRows.map((row) => (
                      <tr key={row.id} className="border-t">
                        <td className="p-2">{row.subject}</td>
                        <td className="p-2">{String(row.score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {detailRank && (
              <p className="rounded-xl bg-accent p-3 text-sm text-navy">{`${e.rank}: ${detailRank.rank} · ${e.level}: ${e.levels[detailRank.level]} · ${e.final}: ${detailRank.score}`}</p>
            )}
            <p className="text-sm font-semibold text-navy">{e.editScore}</p>
            <Field label={e.subject} htmlFor="detail-subject"><select id="detail-subject" className={selectClass} value={scoreEdit.subject} onChange={(event) => changeScoreSelection({ subject: event.target.value })}>{subjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}</select></Field>
            {scoreEdit.mode === "standard" ? <div className="grid gap-4 sm:grid-cols-2">
              <Text label={e.coursework} type="number" min={0} step="any" value={scoreEdit.coursework} onChange={(coursework) => setScoreEdit({ ...scoreEdit, coursework })} required />
              <Text label={e.exam} type="number" min={0} step="any" value={scoreEdit.exam} onChange={(exam) => setScoreEdit({ ...scoreEdit, exam })} required />
            </div> : <fieldset className="space-y-3" data-testid="detail-score-items">
              <p className="text-sm text-muted-foreground">{e.customRule}</p>
              {scoreEdit.items.map((item, index) => <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto] sm:items-end">
                <Field label={e.itemLabel} htmlFor={`detail-item-label-${item.id}`} className="col-span-2 sm:col-span-1"><Input id={`detail-item-label-${item.id}`} className="tap min-h-11 min-w-0" value={item.label} onChange={(event) => patchItem(item.id, { label: event.target.value })} required /></Field>
                <Field label={e.itemScore} htmlFor={`detail-item-score-${item.id}`}><Input id={`detail-item-score-${item.id}`} type="number" min={0} step="any" className="tap min-h-11 min-w-0" value={item.score} onChange={(event) => patchItem(item.id, { score: event.target.value })} required /></Field>
                <Field label={e.itemMax} htmlFor={`detail-item-max-${item.id}`}><Input id={`detail-item-max-${item.id}`} type="number" min={1} step="any" className="tap min-h-11 min-w-0" value={item.max} onChange={(event) => patchItem(item.id, { max: event.target.value })} required /></Field>
                <Button type="button" variant="ghost" size="icon" className="tap self-end" aria-label={`${e.removeItem} ${index + 1}`} disabled={scoreEdit.items.length < 2} onClick={() => setScoreEdit({ ...scoreEdit, items: scoreEdit.items.filter((i) => i.id !== item.id) })}><Trash2 className="h-4 w-4" /></Button>
              </div>)}
              <Button type="button" variant="outline" className="tap min-h-11" onClick={() => setScoreEdit({ ...scoreEdit, items: [...scoreEdit.items, newItem(scoreEdit.items.length + 1)] })}><Plus className="h-4 w-4" />{e.addItem}</Button>
            </fieldset>}
            <p className={valid ? "rounded-xl bg-accent p-3 text-sm font-semibold text-navy" : "rounded-xl bg-destructive/10 p-3 text-sm text-destructive"}>
              {valid ? `${e.final}: ${finalScore(scoreDraft)}` : scoreEdit.mode === "custom" ? e.customInvalid : `${e.scoreInvalid} (${COURSEWORK_MAX} + ${EXAM_MAX})`}
            </p>
          </DialogBody>
          <DialogFooter className={safeDialog.footer}>
            <Button type="button" variant="outline" className="tap min-h-11 flex-1 md:flex-none" disabled={busy} onClick={closeDetail}>{t.finance.cancel}</Button>
            <Button className="tap min-h-11 flex-1 md:flex-none" disabled={busy}>{busy ? t.finance.saving : t.finance.save}</Button>
          </DialogFooter>
        </form>
      </SafeDialogContent>
    </Dialog>
  ) : null;

  if (quick) return editor;

  return <div className="min-w-0 pb-24 md:pb-6">
    <PageHeader title={e.teacherScores} description={e.teacherWorkspaceHint} icon={NotebookPen} actions={<Button data-testid="teacher-add-score" className="tap hidden min-h-11 md:inline-flex" onClick={openScore}><Plus className="h-4 w-4" />{e.addScore}</Button>} />
    <section data-testid="teacher-scores-view" className="space-y-4">
      <p className="rounded-xl bg-accent p-3 text-sm text-navy">{e.scoreRule}</p>
      <div className="grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={e.selectClass}><select aria-label={e.selectClass} className={selectClass} value={effectiveClassId} onChange={(event) => { setClassId(event.target.value); setLevelId(undefined); }}>{assignedClasses.map((schoolClass) => <option key={schoolClass.id} value={schoolClass.id}>{schoolClass.name}</option>)}</select></Field>
        <LevelPick classes={db.classes} classId={effectiveClassId} value={levelId} onChange={setLevelId} />
        <Field label={e.rankSubject}><select aria-label={e.rankSubject} className={selectClass} value={rankSubjectName} onChange={(event) => setRankSubjectSel(event.target.value)}>{subjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}</select></Field>
        <Field label={e.searchStudent} htmlFor="score-list-search"><Input id="score-list-search" type="search" className="tap min-h-11" value={listSearch} onChange={(event) => setListSearch(event.target.value)} /></Field>
      </div>
      <p className="text-sm text-muted-foreground">{e.rankRule}</p>
      <Records headers={[e.rank, e.student, e.score100, e.level]} emptyTitle={e.noScores} rows={ranked.filter((row) => !listSearch.trim() || listIds.has(row.studentId)).map((row) => ({
        id: row.studentId,
        onOpen: () => openDetail(row.studentId),
        cells: [String(row.rank), studentName(row.studentId), String(row.score), e.levels[row.level]],
      }))} />
    </section>
    <Fab label={e.addScore} onClick={openScore} />
    {editor}
    {detail}
  </div>;
}
