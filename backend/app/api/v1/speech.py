import base64

from fastapi import APIRouter, Depends, File, Form, UploadFile
from starlette.concurrency import run_in_threadpool

from app.core.dependencies import stt_service, tts_service
from app.core.errors import PayloadTooLargeError
from app.schemas.speech import SynthesizeRequest, SynthesizeResponse, TranscribeResponse
from app.services.speech.stt_service import SttService
from app.services.speech.tts_service import TtsService

router = APIRouter(prefix="/speech", tags=["speech"])


@router.post("/synthesize", response_model=SynthesizeResponse)
def synthesize(body: SynthesizeRequest, tts: TtsService = Depends(tts_service)) -> SynthesizeResponse:
    audio = tts.synthesize(body.text, voice=body.voice, speed=body.speed)
    return SynthesizeResponse(audio_base64=base64.b64encode(audio.mp3).decode("ascii"),
                              alignment=audio.alignment, duration=audio.duration)


@router.post("/transcribe", response_model=TranscribeResponse)
async def transcribe(
    file: UploadFile = File(...),
    lang: str = Form("en", max_length=10),
    hint: str | None = Form(None, max_length=400),
    stt: SttService = Depends(stt_service),
) -> TranscribeResponse:
    audio = await file.read(stt.max_bytes + 1)
    if len(audio) > stt.max_bytes:
        raise PayloadTooLargeError("The recording is too long.")
    text = await run_in_threadpool(stt.transcribe, audio, lang, hint)
    return TranscribeResponse(text=text)
