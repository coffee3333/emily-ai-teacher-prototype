from fastapi import APIRouter, Depends, Query

from app.core.dependencies import exam_service
from app.models.exam import PASS_PERCENT, ExamAnswer
from app.schemas.exam import (
    CheckPointOut, ExamOut, ExamQuestionOut, GradeRequest, GradeResponse, ItemResultOut,
)
from app.services.exam_service import ExamService

router = APIRouter(prefix="/lessons/{lesson_id}/exam", tags=["exam"])


@router.get("", response_model=ExamOut)
def get_exam(lesson_id: str, seed: int = Query(0, ge=0, le=1_000_000),
             svc: ExamService = Depends(exam_service)) -> ExamOut:
    questions = svc.build(lesson_id, seed)
    return ExamOut(seed=seed, pass_percent=PASS_PERCENT, questions=[
        ExamQuestionOut(id=q.id, kind=q.kind, prompt=q.prompt, case_text=q.case_text, options=q.options)
        for q in questions
    ])


@router.post("/grade", response_model=GradeResponse)
def grade_exam(lesson_id: str, body: GradeRequest, svc: ExamService = Depends(exam_service)) -> GradeResponse:
    result = svc.grade(lesson_id, body.seed,
                       [ExamAnswer(id=a.id, choice=a.choice, text=a.text) for a in body.answers])
    score = result.score
    return GradeResponse(
        graded_by=result.graded_by, summary=result.summary, mood=result.mood, score=score,
        passed=None if score is None else score >= PASS_PERCENT, pass_percent=PASS_PERCENT,
        items=[ItemResultOut(
            id=i.question.id, kind=i.question.kind, chosen=i.chosen, correct_option=i.question.correct,
            chosen_correct=i.chosen_correct,
            checklist=[CheckPointOut(id=c.id, text=c.text, skill=c.skill) for c in i.question.checklist],
            met=i.met, open_weight=i.question.open_weight, points=round(i.points, 3), feedback=i.feedback,
        ) for i in result.items],
    )
