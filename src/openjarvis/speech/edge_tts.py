"""Microsoft Edge neural TTS backend.

Edge TTS streams natural neural voices over HTTPS and is dramatically faster
than CPU-bound local Kokoro on machines without a GPU (sub-second first audio
for a short sentence versus minutes for long replies).  It accepts the same
curated Kokoro-style voice IDs used by the rest of OpenJarvis and maps them to
matching Edge neural voices, so a saved voice selection keeps working.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Dict, List

from openjarvis.core.registry import TTSRegistry
from openjarvis.speech.tts import TTSBackend, TTSResult

logger = logging.getLogger(__name__)

# Curated IDs mirror KokoroTTSBackend.available_voices() so the existing voice
# selector stays stable and an old saved `ttsVoiceId` remains valid.
_VOICES: List[str] = [
    "af_heart",
    "af_bella",
    "af_nicole",
    "af_sarah",
    "af_sky",
    "am_adam",
    "am_michael",
    "bf_emma",
    "bf_isabella",
    "bm_george",
    "bm_lewis",
    "zf_xiaobei",
    "zf_xiaoni",
    "zf_xiaoxiao",
    "zf_xiaoyi",
    "zm_yunjian",
    "zm_yunxi",
    "zm_yunxia",
    "zm_yunyang",
    "jf_alpha",
    "jf_gongitsune",
    "jm_kumo",
]

_VOICE_MAP: Dict[str, str] = {
    "af_heart": "en-US-AriaNeural",
    "af_bella": "en-US-JennyNeural",
    "af_nicole": "en-US-AvaNeural",
    "af_sarah": "en-US-EmmaNeural",
    "af_sky": "en-US-MichelleNeural",
    "am_adam": "en-US-GuyNeural",
    "am_michael": "en-US-AndrewNeural",
    "bf_emma": "en-GB-SoniaNeural",
    "bf_isabella": "en-GB-LibbyNeural",
    "bm_george": "en-GB-RyanNeural",
    "bm_lewis": "en-GB-ThomasNeural",
    "zf_xiaobei": "zh-CN-XiaoyiNeural",
    "zf_xiaoni": "zh-CN-XiaoxiaoNeural",
    "zf_xiaoxiao": "zh-CN-XiaoxiaoNeural",
    "zf_xiaoyi": "zh-CN-XiaoyiNeural",
    "zm_yunjian": "zh-CN-YunjianNeural",
    "zm_yunxi": "zh-CN-YunxiNeural",
    "zm_yunxia": "zh-CN-YunxiaNeural",
    "zm_yunyang": "zh-CN-YunyangNeural",
    "jf_alpha": "ja-JP-NanamiNeural",
    "jf_gongitsune": "ja-JP-NanamiNeural",
    "jm_kumo": "ja-JP-KeitaNeural",
}

_DEFAULT_VOICE = "en-GB-RyanNeural"


def resolve_edge_voice(voice_id: str) -> str:
    """Map a Kokoro-style or native Edge voice ID to an Edge Neural voice."""
    if not voice_id:
        return _DEFAULT_VOICE
    if voice_id in _VOICE_MAP:
        return _VOICE_MAP[voice_id]
    # Native Edge IDs look like "en-US-AriaNeural"; accept them directly.
    if "Neural" in voice_id or voice_id.endswith("Neural"):
        return voice_id
    return _DEFAULT_VOICE


@TTSRegistry.register("edge_tts")
class EdgeTTSBackend(TTSBackend):
    """Fast neural TTS using Microsoft Edge's online voices."""

    backend_id = "edge_tts"

    def __init__(self, timeout: float = 30.0) -> None:
        self._timeout = timeout

    @staticmethod
    def _import_edge():
        try:
            import edge_tts  # type: ignore

            return edge_tts
        except ImportError as exc:
            raise RuntimeError(
                "edge-tts package not installed. Install with: pip install edge-tts"
            ) from exc

    def _synthesize_sync(
        self, text: str, voice: str, rate: str
    ) -> bytes:
        edge_tts = self._import_edge()

        async def _collect() -> bytes:
            communicate = edge_tts.Communicate(text, voice, rate=rate)
            buf = bytearray()
            async for chunk in communicate.stream():
                if chunk.get("type") == "audio":
                    data = chunk.get("data")
                    if data:
                        buf.extend(data)
            return bytes(buf)

        return asyncio.run(asyncio.wait_for(_collect(), timeout=self._timeout))

    def synthesize(
        self,
        text: str,
        *,
        voice_id: str = "",
        speed: float = 1.0,
        output_format: str = "mp3",
    ) -> TTSResult:
        if not text or not text.strip():
            return TTSResult(audio=b"", format="mp3", voice_id=voice_id)

        voice = resolve_edge_voice(voice_id)
        # Edge expects a percentage delta, e.g. "+10%" / "-5%".
        pct = max(-50, min(100, round((speed - 1.0) * 100)))
        rate = f"{pct:+d}%"

        try:
            audio = self._synthesize_sync(text.strip(), voice, rate)
        except asyncio.TimeoutError as exc:
            raise RuntimeError(
                f"Edge TTS timed out after {self._timeout:.0f}s"
            ) from exc
        except Exception as exc:
            # Network/HTTP failures from edge-tts surface as plain exceptions.
            raise RuntimeError(f"Edge TTS synthesis failed: {exc}") from exc

        if not audio:
            raise RuntimeError("Edge TTS returned no audio")

        return TTSResult(
            audio=audio,
            format="mp3",
            # ~48 kbps mono MP3; used only for coarse telemetry/UI metadata.
            duration_seconds=round(len(audio) * 8 / 48000, 2),
            voice_id=voice_id or "bm_george",
            sample_rate=24000,
            metadata={"backend": "edge_tts", "edge_voice": voice},
        )

    def available_voices(self) -> List[str]:
        return list(_VOICES)

    def health(self) -> bool:
        # Do not make a network round-trip on every health probe; being
        # importable is enough to report ready, and synthesis surfaces any
        # transient network failure with a clear error.
        try:
            self._import_edge()
            return True
        except Exception:
            return False


__all__ = ["EdgeTTSBackend", "resolve_edge_voice"]
