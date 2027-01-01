"""Direct cloud API router — bypasses the engine system entirely.

Reads API keys from the process environment, with a legacy
~/.openjarvis/cloud-keys.env fallback for non-desktop/manual setups. Uses
httpx directly so no cloud SDK packages are required.
"""

from __future__ import annotations

import json
import os
from collections.abc import AsyncIterator
from typing import Any, Sequence

import httpx

from openjarvis.core.ollama_host import ollama_host_from_env
from openjarvis.core.paths import get_config_dir
from openjarvis.core.types import Message

# ---------------------------------------------------------------------------
# Key / provider detection
# ---------------------------------------------------------------------------

_CLOUD_ENV_FILE = get_config_dir() / "cloud-keys.env"

_OPENAI_PREFIXES = ("gpt-", "o1-", "o3-", "o4-", "chatgpt-")
_ANTHROPIC_PREFIXES = ("claude-",)
_GOOGLE_PREFIXES = ("gemini-",)
_MINIMAX_PREFIXES = ("MiniMax-",)
# Atlas Cloud IDs are already "vendor/model", so they must be recognised by
# their routing prefix before the generic '"/" means OpenRouter' fallback
# below — otherwise "atlascloud/openai/gpt-4.1-mini" is sent to OpenRouter.
_ATLASCLOUD_PREFIX = "atlascloud/"

# 9router (OpenCode free models) — prefix for routing
_NINEROUTER_PREFIX = "9router/"
# Also support "oc/" prefix for OpenCode models and "my-combo" as special model
_NINEROUTER_MODEL_PREFIXES = ("oc/", "my-combo")

# OpenCode — prefix for routing (opencode/* for models via OpenCode proxy)
_OPENCODE_PREFIX = "opencode/"

# FreeLLMAPI — prefix for routing
_FREELLM_PREFIX = "freellmapi/"

# HuggingFace orgs that host local-only quantised models — never route to cloud.
_LOCAL_HF_ORGS = (
    "mlx-community/",
    "bartowski/",
    "unsloth/",
    "lmstudio-community/",
)


def _load_keys() -> dict[str, str]:
    """Read available cloud keys every call so live updates are picked up."""
    keys: dict[str, str] = {}
    # File first, then fall back to process environment
    if _CLOUD_ENV_FILE.exists():
        for raw in _CLOUD_ENV_FILE.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                val = v.strip()
                if (val.startswith('"') and val.endswith('"')) or (
                    val.startswith("'") and val.endswith("'")
                ):
                    if len(val) >= 2:
                        val = val[1:-1]
                keys[k.strip()] = val
    # Process env can override (e.g. during testing)
    for name in (
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "OPENROUTER_API_KEY",
        "MINIMAX_API_KEY",
        "ATLASCLOUD_API_KEY",
        "NINEROUTER_API_KEY",
        "FREELLM_API_KEY",
    ):
        val = os.environ.get(name)
        if val:
            keys[name] = val
    return keys


def get_provider(model: str) -> str | None:
    """Return the provider for a model name, or None if it's a local model."""
    # Bare GPT-OSS names and Ollama tags are local, despite the "gpt-" prefix.
    # Provider-qualified IDs (e.g. "openai/gpt-oss-20b") still route to cloud.
    if model == "gpt-oss" or model.startswith(("gpt-oss:", "gpt-oss-")):
        return None
    if any(model.startswith(p) for p in _OPENAI_PREFIXES):
        return "openai"
    if any(model.startswith(p) for p in _ANTHROPIC_PREFIXES):
        return "anthropic"
    if any(model.startswith(p) for p in _GOOGLE_PREFIXES):
        return "google"
    if any(model.startswith(p) for p in _MINIMAX_PREFIXES):
        return "minimax"
    if model.startswith(_ATLASCLOUD_PREFIX):
        return "atlascloud"
    # 9router / OpenCode models: "9router/*", "oc/*", or "my-combo"
    if model.startswith(_NINEROUTER_PREFIX) or any(model.startswith(p) for p in _NINEROUTER_MODEL_PREFIXES):
        return "ninerouter"
    # OpenCode: "opencode/*"
    if model.startswith(_OPENCODE_PREFIX):
        return "opencode"
    # FreeLLMAPI: "freellmapi/*"
    if model.startswith(_FREELLM_PREFIX):
        return "freellmapi"
    if any(model.startswith(org) for org in _LOCAL_HF_ORGS):
        return None  # local model, never route to cloud
    if "/" in model:  # openrouter format: "meta-llama/llama-3-8b"
        return "openrouter"
    return None


def is_cloud_model(model: str) -> bool:
    """Return True if the model is served by a cloud provider."""
    return get_provider(model) is not None


def _openrouter_model_id(model: str) -> str:
    """Return the provider-facing ID for an OpenRouter model."""
    prefix = "openrouter/"
    candidate = model.removeprefix(prefix)
    # OpenRouter owns IDs such as "openrouter/auto" itself. Only remove the
    # LiteLLM routing prefix when the remainder is still a provider/model ID.
    if model.startswith(prefix) and "/" in candidate:
        return candidate
    return model


# ---------------------------------------------------------------------------
# Message conversion
# ---------------------------------------------------------------------------


def _to_openai_msgs(messages: Sequence[Message]) -> list[dict[str, Any]]:
    out = []
    for m in messages:
        role = m.role.value if hasattr(m.role, "value") else str(m.role)
        entry = {"role": role, "content": m.content or ""}
        if getattr(m, "tool_calls", None):
            entry["tool_calls"] = [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {"name": tc.name, "arguments": tc.arguments},
                }
                for tc in m.tool_calls
            ]
        if getattr(m, "tool_call_id", None):
            entry["tool_call_id"] = m.tool_call_id
        if getattr(m, "name", None):
            entry["name"] = m.name
        out.append(entry)
    return out


def _to_anthropic_msgs(
    messages: Sequence[Message],
) -> tuple[str, list[dict[str, Any]]]:
    """Return (system_text, chat_messages) in Anthropic format."""
    system_text = ""
    chat: list[dict[str, Any]] = []
    for m in messages:
        role = m.role.value if hasattr(m.role, "value") else str(m.role)
        if role == "system":
            system_text = m.content or ""
        else:
            # Anthropic only allows "user" and "assistant"
            ar = "user" if role != "assistant" else "assistant"
            chat.append({"role": ar, "content": m.content or ""})
    return system_text, chat


def _to_google_contents(messages: Sequence[Message]) -> list[dict[str, Any]]:
    """Convert to Google Gemini content format."""
    contents = []
    for m in messages:
        role = m.role.value if hasattr(m.role, "value") else str(m.role)
        if role == "system":
            # Gemini doesn't have a system role in the contents array;
            # prepend as a user message.
            contents.append({"role": "user", "parts": [{"text": m.content or ""}]})
            contents.append({"role": "model", "parts": [{"text": "Understood."}]})
        elif role == "assistant":
            contents.append({"role": "model", "parts": [{"text": m.content or ""}]})
        else:
            contents.append({"role": "user", "parts": [{"text": m.content or ""}]})
    return contents


# ---------------------------------------------------------------------------
# Streaming generators
# ---------------------------------------------------------------------------


async def _stream_openai(
    model: str,
    messages: Sequence[Message],
    temperature: float,
    max_tokens: int,
    base_url: str = "https://api.openai.com/v1",
    api_key_name: str = "OPENAI_API_KEY",
) -> AsyncIterator[str]:
    keys = _load_keys()
    api_key = keys.get(api_key_name, "")
    if not api_key:
        raise ValueError(f"{api_key_name} not set — add it in the Cloud Models tab")

    payload = {
        "model": model,
        "messages": _to_openai_msgs(messages),
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }

    async with httpx.AsyncClient(timeout=180) as client:
        async with client.stream(
            "POST",
            f"{base_url}/chat/completions",
            json=payload,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                    delta = chunk["choices"][0]["delta"].get("content") or ""
                    if delta:
                        yield delta
                except Exception:
                    pass


async def _stream_anthropic(
    model: str,
    messages: Sequence[Message],
    temperature: float,
    max_tokens: int,
) -> AsyncIterator[str]:
    keys = _load_keys()
    api_key = keys.get("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise ValueError("ANTHROPIC_API_KEY not set — add it in the Cloud Models tab")

    system_text, chat_msgs = _to_anthropic_msgs(messages)
    payload: dict[str, Any] = {
        "model": model,
        "messages": chat_msgs,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": True,
    }
    if system_text:
        payload["system"] = system_text

    async with httpx.AsyncClient(timeout=180) as client:
        async with client.stream(
            "POST",
            "https://api.anthropic.com/v1/messages",
            json=payload,
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                try:
                    event = json.loads(data)
                    if event.get("type") == "content_block_delta":
                        text = event.get("delta", {}).get("text", "")
                        if text:
                            yield text
                except Exception:
                    pass


async def _stream_google(
    model: str,
    messages: Sequence[Message],
    temperature: float,
    max_tokens: int,
) -> AsyncIterator[str]:
    keys = _load_keys()
    api_key = keys.get("GEMINI_API_KEY") or keys.get("GOOGLE_API_KEY", "")
    if not api_key:
        raise ValueError("GEMINI_API_KEY not set — add it in the Cloud Models tab")

    contents = _to_google_contents(messages)
    payload: dict[str, Any] = {
        "contents": contents,
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
        },
    }

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:streamGenerateContent?alt=sse&key={api_key}"
    )

    async with httpx.AsyncClient(timeout=180) as client:
        async with client.stream("POST", url, json=payload) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                try:
                    chunk = json.loads(data)
                    parts = (
                        chunk.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [])
                    )
                    for part in parts:
                        text = part.get("text", "")
                        if text:
                            yield text
                except Exception:
                    pass


# ---------------------------------------------------------------------------
# Local (Ollama) direct streaming — bypasses engine routing entirely
# ---------------------------------------------------------------------------


def _ollama_host() -> str:
    return ollama_host_from_env()


async def stream_local(
    model: str,
    messages: Sequence[Message],
    temperature: float = 0.7,
    max_tokens: int = 1024,
) -> AsyncIterator[str]:
    """Stream tokens directly from Ollama, bypassing the engine system."""
    payload = {
        "model": model,
        "messages": _to_openai_msgs(messages),
        "stream": True,
        # Disable extended thinking (Qwen3.5 etc.) — when enabled all tokens
        # go into the 'thinking' field and 'content' stays empty.
        "think": False,
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
        },
    }
    host = _ollama_host()
    async with httpx.AsyncClient(timeout=300) as client:
        async with client.stream("POST", f"{host}/api/chat", json=payload) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line:
                    continue
                try:
                    data = json.loads(line)
                    token = data.get("message", {}).get("content", "")
                    if token:
                        yield token
                    if data.get("done"):
                        break
                except Exception:
                    pass


async def list_local_models() -> list[str]:
    """Return Ollama model names directly from the Ollama API."""
    host = _ollama_host()
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{host}/api/tags")
            resp.raise_for_status()
            data = resp.json()
            return [m["name"] for m in data.get("models", [])]
    except Exception:
        return []


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


async def stream_cloud(
    model: str,
    messages: Sequence[Message],
    temperature: float = 0.7,
    max_tokens: int = 1024,
) -> AsyncIterator[str]:
    """Stream tokens from a cloud provider for the given model."""
    provider = get_provider(model)

    if provider == "openai":
        async for token in _stream_openai(model, messages, temperature, max_tokens):
            yield token

    elif provider == "anthropic":
        async for token in _stream_anthropic(model, messages, temperature, max_tokens):
            yield token

    elif provider == "google":
        async for token in _stream_google(model, messages, temperature, max_tokens):
            yield token

    elif provider == "openrouter":
        keys = _load_keys()
        api_key = keys.get("OPENROUTER_API_KEY", "")
        if not api_key:
            raise ValueError(
                "OPENROUTER_API_KEY not set — add it in the Cloud Models tab"
            )
        async for token in _stream_openai(
            _openrouter_model_id(model),
            messages,
            temperature,
            max_tokens,
            base_url="https://openrouter.ai/api/v1",
            api_key_name="OPENROUTER_API_KEY",
        ):
            yield token

    elif provider == "atlascloud":
        keys = _load_keys()
        api_key = keys.get("ATLASCLOUD_API_KEY", "")
        if not api_key:
            raise ValueError(
                "ATLASCLOUD_API_KEY not set — add it in the Cloud Models tab"
            )
        async for token in _stream_openai(
            model.removeprefix(_ATLASCLOUD_PREFIX),
            messages,
            temperature,
            max_tokens,
            base_url="https://api.atlascloud.ai/v1",
            api_key_name="ATLASCLOUD_API_KEY",
        ):
            yield token

    elif provider == "minimax":
        keys = _load_keys()
        api_key = keys.get("MINIMAX_API_KEY", "")
        if not api_key:
            raise ValueError("MINIMAX_API_KEY not set — add it in the Cloud Models tab")
        async for token in _stream_openai(
            model,
            messages,
            temperature,
            max_tokens,
            base_url="https://api.minimax.io/v1",
            api_key_name="MINIMAX_API_KEY",
        ):
            yield token

    elif provider == "ninerouter":
        keys = _load_keys()
        api_key = keys.get("NINEROUTER_API_KEY", "")
        if not api_key:
            raise ValueError(
                "NINEROUTER_API_KEY not set — add it in the Cloud Models tab"
            )
        # 9router uses OpenAI-compatible API
        # Use local 9router by default (can override with NINEROUTER_BASE_URL env var)
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        # Strip the "9router/" prefix if present
        clean_model = model.removeprefix(_NINEROUTER_PREFIX)
        async for token in _stream_openai(
            clean_model,
            messages,
            temperature,
            max_tokens,
            base_url=base_url,
            api_key_name="NINEROUTER_API_KEY",
        ):
            yield token

    elif provider == "freellmapi":
        keys = _load_keys()
        api_key = keys.get("FREELLM_API_KEY", "")
        if not api_key:
            raise ValueError(
                "FREELLM_API_KEY not set — add it in the Cloud Models tab"
            )
        # FreeLLMAPI uses OpenAI-compatible API
        # Default to local FreeLLMAPI server (can override with FREELLM_BASE_URL env var)
        base_url = os.environ.get("FREELLM_BASE_URL", "http://127.0.0.1:3001/v1")
        # Strip the "freellmapi/" prefix if present
        clean_model = model.removeprefix(_FREELLM_PREFIX)
        async for token in _stream_openai(
            clean_model,
            messages,
            temperature,
            max_tokens,
            base_url=base_url,
            api_key_name="FREELLM_API_KEY",
        ):
            yield token

    elif provider == "opencode":
        keys = _load_keys()
        api_key = keys.get("NINEROUTER_API_KEY", "")
        if not api_key:
            raise ValueError(
                "NINEROUTER_API_KEY not set — add it in the Cloud Models tab"
            )
        # OpenCode models route through 9router (OpenAI-compatible)
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        clean_model = model.removeprefix(_OPENCODE_PREFIX)
        async for token in _stream_openai(
            clean_model,
            messages,
            temperature,
            max_tokens,
            base_url=base_url,
            api_key_name="NINEROUTER_API_KEY",
        ):
            yield token

    else:
        raise ValueError(f"Unknown cloud provider for model: {model!r}")


async def generate_cloud(
    model: str,
    messages: Sequence[Message],
    temperature: float = 0.7,
    max_tokens: int = 1024,
) -> str:
    """Non-streaming wrapper that collects stream_cloud output."""
    content = ""
    async for token in stream_cloud(model, messages, temperature, max_tokens):
        content += token
    return content


async def _stream_openai_with_tools(
    model: str,
    messages: Sequence[Message],
    temperature: float,
    max_tokens: int,
    *,
    tools: list[dict[str, Any]] | None = None,
    base_url: str = "https://api.openai.com/v1",
    api_key_name: str = "OPENAI_API_KEY",
):
    """Yield StreamChunks (content + tool_call deltas) from an OpenAI-compat API."""
    from openjarvis.engine._stubs import StreamChunk

    keys = _load_keys()
    api_key = keys.get(api_key_name, "")
    if not api_key:
        raise ValueError(f"{api_key_name} not set — add it in the Cloud Models tab")

    payload: dict[str, Any] = {
        "model": model,
        "messages": _to_openai_msgs(messages),
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"

    async with httpx.AsyncClient(timeout=180) as client:
        async with client.stream(
            "POST",
            f"{base_url}/chat/completions",
            json=payload,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except json.JSONDecodeError:
                    continue
                choice = (chunk.get("choices") or [{}])[0]
                delta = choice.get("delta") or {}
                finish = choice.get("finish_reason")
                content = delta.get("content")
                tool_calls = delta.get("tool_calls")
                usage = chunk.get("usage")
                if content or tool_calls or finish or usage:
                    yield StreamChunk(
                        content=content,
                        tool_calls=tool_calls,
                        finish_reason=finish,
                        usage=usage,
                    )


async def stream_cloud_with_tools(
    model: str,
    messages: Sequence[Message],
    tools: list[dict[str, Any]] | None = None,
    temperature: float = 0.7,
    max_tokens: int = 1024,
):
    """Stream a cloud response with optional tools, yielding StreamChunks."""
    from openjarvis.engine._stubs import StreamChunk

    provider = get_provider(model)
    if provider == "ninerouter":
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        clean_model = model.removeprefix(_NINEROUTER_PREFIX)
        async for chunk in _stream_openai_with_tools(
            clean_model,
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url=base_url,
            api_key_name="NINEROUTER_API_KEY",
        ):
            yield chunk
    elif provider == "freellmapi":
        base_url = os.environ.get("FREELLM_BASE_URL", "http://127.0.0.1:3001/v1")
        clean_model = model.removeprefix(_FREELLM_PREFIX)
        async for chunk in _stream_openai_with_tools(
            clean_model,
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url=base_url,
            api_key_name="FREELLM_API_KEY",
        ):
            yield chunk
    elif provider == "opencode":
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        clean_model = model.removeprefix(_OPENCODE_PREFIX)
        async for chunk in _stream_openai_with_tools(
            clean_model,
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url=base_url,
            api_key_name="NINEROUTER_API_KEY",
        ):
            yield chunk
    elif provider == "openai":
        async for chunk in _stream_openai_with_tools(
            model,
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url="https://api.openai.com/v1",
            api_key_name="OPENAI_API_KEY",
        ):
            yield chunk
    elif provider == "openrouter":
        async for chunk in _stream_openai_with_tools(
            _openrouter_model_id(model),
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url="https://openrouter.ai/api/v1",
            api_key_name="OPENROUTER_API_KEY",
        ):
            yield chunk
    elif provider == "atlascloud":
        async for chunk in _stream_openai_with_tools(
            model.removeprefix(_ATLASCLOUD_PREFIX),
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url="https://api.atlascloud.ai/v1",
            api_key_name="ATLASCLOUD_API_KEY",
        ):
            yield chunk
    elif provider == "minimax":
        async for chunk in _stream_openai_with_tools(
            model,
            messages,
            temperature,
            max_tokens,
            tools=tools,
            base_url="https://api.minimax.io/v1",
            api_key_name="MINIMAX_API_KEY",
        ):
            yield chunk
    else:
        # Providers with non-OpenAI streaming (anthropic/google) or no tool
        # support: fall back to plain content streaming as StreamChunks.
        async for token in stream_cloud(model, messages, temperature, max_tokens):
            yield StreamChunk(content=token)
        yield StreamChunk(finish_reason="stop")


async def _cloud_chat_completion(
    model: str,
    messages: Sequence[Message],
    tools: list[dict[str, Any]] | None,
    temperature: float = 0.7,
    max_tokens: int = 1024,
) -> dict[str, Any]:
    """Single-turn cloud chat completion with optional tools.

    Returns the full OpenAI-compatible response dict (with choices, usage, etc.).
    """
    keys = _load_keys()
    provider = get_provider(model)
    if provider == "ninerouter":
        api_key = keys.get("NINEROUTER_API_KEY", "")
        if not api_key:
            raise ValueError("NINEROUTER_API_KEY not set")
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        clean_model = model.removeprefix(_NINEROUTER_PREFIX)
        payload = {
            "model": clean_model,
            "messages": _to_openai_msgs(messages),
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        async with httpx.AsyncClient(timeout=180) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                json=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
            )
            resp.raise_for_status()
            return resp.json()
    elif provider == "freellmapi":
        api_key = keys.get("FREELLM_API_KEY", "")
        if not api_key:
            raise ValueError("FREELLM_API_KEY not set")
        base_url = os.environ.get("FREELLM_BASE_URL", "http://127.0.0.1:3001/v1")
        clean_model = model.removeprefix(_FREELLM_PREFIX)
        payload = {
            "model": clean_model,
            "messages": _to_openai_msgs(messages),
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        async with httpx.AsyncClient(timeout=180) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                json=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
            )
            resp.raise_for_status()
            return resp.json()
    elif provider == "opencode":
        api_key = keys.get("NINEROUTER_API_KEY", "")
        if not api_key:
            raise ValueError("NINEROUTER_API_KEY not set")
        base_url = os.environ.get("NINEROUTER_BASE_URL", "http://localhost:20128/v1")
        clean_model = model.removeprefix(_OPENCODE_PREFIX)
        payload = {
            "model": clean_model,
            "messages": _to_openai_msgs(messages),
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        async with httpx.AsyncClient(timeout=180) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                json=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
            )
            resp.raise_for_status()
            return resp.json()
    else:
        # Fallback to plain generate_cloud for other providers (no tools support)
        content = await generate_cloud(model, messages, temperature, max_tokens)
        return {
            "choices": [{"message": {"role": "assistant", "content": content}}],
            "usage": {},
        }


async def generate_cloud_with_tools(
    model: str,
    messages: Sequence[Message],
    tools: list[dict[str, Any]] | None,
    temperature: float = 0.7,
    max_tokens: int = 1024,
    max_turns: int = 5,
) -> dict[str, Any]:
    """Non-streaming cloud generation with tool-calling loop.

    Returns a dict with keys: "content", "tool_calls", "usage", "finish_reason".
    """
    current_messages = list(messages)
    tool_specs = tools or []

    for _turn in range(max_turns):
        data = await _cloud_chat_completion(
            model, current_messages, tool_specs, temperature, max_tokens
        )
        choices = data.get("choices", [])
        if not choices:
            return {"content": "", "tool_calls": [], "usage": data.get("usage", {}), "finish_reason": "error"}

        choice = choices[0]
        msg = choice.get("message", {})
        content = msg.get("content") or ""
        tool_calls = msg.get("tool_calls", [])

        if not tool_calls:
            return {
                "content": content,
                "tool_calls": [],
                "usage": data.get("usage", {}),
                "finish_reason": choice.get("finish_reason", "stop"),
            }

        # Tool calls found - we return them for the caller to execute
        # The caller (agent handler) will execute tools and call this again
        # with updated messages
        return {
            "content": content,
            "tool_calls": tool_calls,
            "usage": data.get("usage", {}),
            "finish_reason": "tool_calls",
        }

    return {"content": "", "tool_calls": [], "usage": {}, "finish_reason": "max_turns"}
