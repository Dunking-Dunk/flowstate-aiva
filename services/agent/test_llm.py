"""Checks of the model layer (llm.py): the translation to and from OpenRouter, the fallback list, the time limits and the circuit breaker.
Run with `python test_llm.py`. No network: the model is a fake."""
import asyncio
import json
import os

import llm

ENV = ("LLM_ROUTER", "LLM_API_KEY", "LLM_MODEL", "OPENROUTER_API_KEY", "OPENROUTER_MODEL", "OPENROUTER_FALLBACKS", "OPENROUTER_DATA_COLLECTION")


def clean_env():
    for k in ENV:
        os.environ.pop(k, None)
    llm.BREAKER.recent.clear()
    llm.BREAKER.open_until = 0.0


def openrouter_env():
    clean_env()
    os.environ["LLM_ROUTER"], os.environ["OPENROUTER_API_KEY"] = "openrouter", "k"


class _Resp:
    def __init__(self, status, data):
        self.status, self._d = status, data

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def json(self):
        return self._d


class _Http:
    """Answers with the scripted replies, one per call (an Exception is raised); records every request."""

    def __init__(self, *replies):
        self.replies, self.sent = list(replies), []

    def get(self, url, headers=None, timeout=None, **k):
        self.sent.append({"url": url, "method": "get", "headers": headers})
        return self.replies.pop(0) if self.replies else _Resp(200, {})

    def post(self, url, json=None, headers=None, timeout=None, **k):  # noqa: A002
        self.sent.append({"url": url, "json": json, "headers": headers, "timeout": timeout.total})
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def _ok(text=None, tool=None, model="google/gemini-3.5-flash-lite"):
    msg = {"content": text}
    if tool:
        msg["tool_calls"] = [{"id": "c1", "type": "function", "function": {"name": tool[0], "arguments": json.dumps(tool[1])}}]
    return _Resp(200, {"model": model, "provider": "Google AI Studio", "choices": [{"message": msg, "finish_reason": "stop"}]})


BODY = {
    "systemInstruction": {"parts": [{"text": "You are AIVA."}]},
    "contents": [{"role": "user", "parts": [{"text": "how do I get to Guindy?"}]}],
    "tools": [{"functionDeclarations": [{"name": "route_info", "description": "Show the way.", "parameters": {"type": "OBJECT", "properties": {"station": {"type": "STRING"}}, "required": ["station"]}}]}],
    "toolConfig": {"functionCallingConfig": {"mode": "AUTO"}},
    "generationConfig": {"temperature": 0.5, "maxOutputTokens": 400},
}


def test_which_router_and_whether_it_is_configured():
    clean_env()
    assert llm.router() == "gemini" and not llm.configured()
    os.environ["LLM_API_KEY"] = "k"
    assert not llm.configured()  # a key without a model is not enough
    os.environ["LLM_MODEL"] = "m"
    assert llm.configured()
    openrouter_env()
    assert llm.router() == "openrouter" and llm.configured()
    os.environ.pop("OPENROUTER_API_KEY")
    assert not llm.configured()
    clean_env()


def test_the_model_list_is_the_lead_then_fallbacks_without_repeats_and_at_most_three():
    clean_env()
    assert llm.models() == ["google/gemini-3.5-flash-lite", "openai/gpt-4.1-mini", "deepseek/deepseek-v4-flash"]
    os.environ["OPENROUTER_MODEL"], os.environ["OPENROUTER_FALLBACKS"] = "a/x", "a/x, b/y ,c/z,d/w"
    assert llm.models() == ["a/x", "b/y", "c/z"]
    clean_env()


def test_the_request_is_translated_with_the_tools_the_fallbacks_and_the_privacy_setting():
    openrouter_env()
    p = llm.to_openrouter(BODY)
    assert p["models"][0] == "google/gemini-3.5-flash-lite" and len(p["models"]) == 3
    assert p["messages"] == [{"role": "system", "content": "You are AIVA."}, {"role": "user", "content": "how do I get to Guindy?"}]
    assert p["tools"][0]["function"]["name"] == "route_info"
    assert p["tools"][0]["function"]["parameters"]["type"] == "object" and p["tools"][0]["function"]["parameters"]["properties"]["station"]["type"] == "string"
    assert p["tool_choice"] == "auto" and p["max_tokens"] == 400 and p["temperature"] == 0.5 and p["stream"] is False
    assert p["provider"] == {"sort": "latency", "data_collection": "deny"}
    clean_env()


def test_a_tool_round_trip_keeps_each_result_with_its_call():
    openrouter_env()
    body = {
        **BODY,
        "contents": [
            {"role": "user", "parts": [{"text": "show the green line and then the way to Guindy"}]},
            {"role": "model", "parts": [{"functionCall": {"name": "show_stations", "args": {"line": "green"}}}, {"functionCall": {"name": "route_info", "args": {"station": "guindy"}}}]},
            {"role": "user", "parts": [{"functionResponse": {"name": "route_info", "response": {"ok": True, "store_says": "Blue line, 9 stops"}}}, {"functionResponse": {"name": "show_stations", "response": {"ok": True}}}]},
        ],
        "toolConfig": {"functionCallingConfig": {"mode": "NONE"}},
    }
    m = llm.to_openrouter(body)["messages"]
    assistant = m[2]
    ids = {c["function"]["name"]: c["id"] for c in assistant["tool_calls"]}
    assert [c["function"]["name"] for c in assistant["tool_calls"]] == ["show_stations", "route_info"]
    by_call = {t["tool_call_id"]: json.loads(t["content"]) for t in m[3:]}
    assert by_call[ids["route_info"]]["store_says"] == "Blue line, 9 stops"  # paired by name, not by order
    assert by_call[ids["show_stations"]] == {"ok": True}
    assert llm.to_openrouter(body)["tool_choice"] == "none"
    clean_env()


def test_a_json_reply_is_asked_for_in_the_prompt_and_cleaned_when_it_comes_back():
    openrouter_env()
    body = {
        "systemInstruction": {"parts": [{"text": "Reword it."}]},
        "contents": [{"role": "user", "parts": [{"text": "{}"}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": {"type": "OBJECT", "properties": {"reply": {"type": "STRING"}}, "required": ["reply"]}},
    }
    p = llm.to_openrouter(body)
    assert p["response_format"] == {"type": "json_object"} and '"type": "string"' in p["messages"][0]["content"] and "tools" not in p
    fenced = {"choices": [{"message": {"content": 'Sure!\n```json\n{"reply": "Hello"}\n```'}}]}
    assert json.loads(llm.from_openrouter(fenced, True)["candidates"][0]["content"]["parts"][0]["text"]) == {"reply": "Hello"}
    clean_env()


def test_a_tool_call_comes_back_in_the_shape_the_loop_reads():
    out = llm.from_openrouter({"model": "m", "choices": [{"message": {"content": None, "tool_calls": [{"id": "c9", "function": {"name": "route_info", "arguments": '{"station": "guindy"}'}}]}}]})
    assert out["candidates"][0]["content"]["parts"] == [{"functionCall": {"name": "route_info", "args": {"station": "guindy"}, "id": "c9"}}]
    broken = llm.from_openrouter({"choices": [{"message": {"tool_calls": [{"id": "c", "function": {"name": "x", "arguments": "{not json"}}]}}]})
    assert broken["candidates"][0]["content"]["parts"][0]["functionCall"]["args"] == {}  # a half-written argument list is an empty one, never a crash


def test_generate_through_openrouter_sends_the_key_and_a_short_time_limit():
    openrouter_env()
    http = _Http(_ok(tool=("route_info", {"station": "guindy"})))
    data, why = asyncio.run(llm.generate(http, BODY, 8.0))
    assert why == "ok" and data["candidates"][0]["content"]["parts"][0]["functionCall"]["name"] == "route_info"
    sent = http.sent[0]
    assert sent["url"] == llm.OPENROUTER_URL and sent["headers"]["Authorization"] == "Bearer k"
    assert sent["timeout"] == llm.OPENROUTER_MAX_CALL_S  # the caller asked for 8 s: not through OpenRouter
    clean_env()


def test_a_web_search_request_cannot_go_through_openrouter():
    openrouter_env()
    data, why = asyncio.run(llm.generate(_Http(), {**BODY, "tools": [{"google_search": {}}]}, 3.0))
    assert data is None and why == "unsupported"
    clean_env()


def test_warming_opens_the_connection_only_through_openrouter_and_never_fails():
    clean_env()
    http = _Http()
    asyncio.run(llm.warm(http))
    assert not http.sent  # calling Google directly: nothing to warm
    openrouter_env()
    http = _Http(_Resp(200, {}))
    asyncio.run(llm.warm(http))
    assert http.sent[0]["url"].startswith("https://openrouter.ai/") and http.sent[0]["headers"]["Authorization"] == "Bearer k"
    asyncio.run(llm.warm(_Http(asyncio.TimeoutError())))  # an unreachable service is not an error here
    clean_env()


def test_without_a_key_nothing_is_sent():
    clean_env()
    http = _Http()
    assert asyncio.run(llm.generate(http, BODY, 3.0)) == (None, "no_key") and not http.sent


def test_failures_are_named_and_three_in_a_row_open_the_breaker_so_callers_stop_waiting():
    openrouter_env()
    http = _Http(_Resp(429, {}), asyncio.TimeoutError(), _Resp(503, {}))
    why = [asyncio.run(llm.generate(http, BODY, 3.0))[1] for _ in range(3)]
    assert why == ["http_429", "TimeoutError", "http_503"]
    again = _Http()
    assert asyncio.run(llm.generate(again, BODY, 3.0)) == (None, "breaker_open") and not again.sent  # answered at once, nothing sent
    clean_env()


def test_the_breaker_closes_after_its_cool_down_and_a_success_clears_the_count():
    now = {"t": 100.0}
    b = llm.Breaker(failures=2, window_s=30, cooldown_s=20, clock=lambda: now["t"])
    b.failed()
    b.failed()
    assert not b.allow()
    now["t"] += 21
    assert b.allow()
    b.failed()
    b.ok()
    b.failed()
    assert b.allow()  # one failure, a success, one failure: not two in a row


def test_a_request_problem_is_not_a_service_outage():
    openrouter_env()
    http = _Http(*[_Resp(400, {}) for _ in range(4)])
    for _ in range(4):
        assert asyncio.run(llm.generate(http, BODY, 3.0))[1] == "http_400"
    assert llm.BREAKER.allow()
    clean_env()


def test_limits_are_short_through_openrouter_and_unchanged_directly():
    clean_env()
    assert llm.cap(8.0) == 8.0 and llm.budget(14.0) == 14.0
    openrouter_env()
    assert llm.cap(8.0) == llm.OPENROUTER_MAX_CALL_S and llm.budget(14.0) == llm.OPENROUTER_BUDGET_S and llm.cap(1.0) == 1.0
    clean_env()


def test_calling_google_directly_is_as_it_was():
    clean_env()
    os.environ["LLM_API_KEY"], os.environ["LLM_MODEL"] = "k", "gemini-x"
    http = _Http(_Resp(200, {"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}), _Resp(429, {}))
    data, why = asyncio.run(llm.generate(http, BODY, 5.0))
    assert why == "ok" and data["candidates"][0]["content"]["parts"][0]["text"] == "hi"
    assert http.sent[0]["url"] == llm.GEMINI_URL.format(model="gemini-x") and http.sent[0]["headers"] == {"x-goog-api-key": "k"} and http.sent[0]["timeout"] == 5.0
    assert http.sent[0]["json"] is BODY  # the request goes out untouched
    assert asyncio.run(llm.generate(http, BODY, 5.0)) == (None, "http_429")
    clean_env()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
