from fastapi import APIRouter, Depends, Response

from app.core.dependencies import tutor_service
from app.schemas.tutor import MessageRequest, MessageResponse, SessionResponse, StartSessionRequest
from app.services.tutor.tutor_service import TutorService

router = APIRouter(prefix="/tutor", tags=["tutor"])


@router.post("/sessions", response_model=SessionResponse, status_code=201)
def start_session(body: StartSessionRequest, svc: TutorService = Depends(tutor_service)) -> SessionResponse:
    session = svc.start(body.lesson_id)
    return SessionResponse(session_id=session.id, lesson_id=session.lesson_id)


@router.delete("/sessions/{session_id}", status_code=204)
def forget_session(session_id: str, svc: TutorService = Depends(tutor_service)) -> Response:
    svc.forget(session_id)
    return Response(status_code=204)


@router.post("/sessions/{session_id}/messages", response_model=MessageResponse)
def send_message(session_id: str, body: MessageRequest,
                 svc: TutorService = Depends(tutor_service)) -> MessageResponse:
    r = svc.reply(session_id, body.text, card_ref=body.card_ref,
                  card_revealed=body.card_revealed, spoken=body.spoken)
    return MessageResponse(reply=r.reply, intent=r.intent, mood=r.mood, asks_back=r.asks_back)
