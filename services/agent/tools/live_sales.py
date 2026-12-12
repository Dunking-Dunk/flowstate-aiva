"""Live scenarios for the TV counter: the real model, the real engine, real catalogue. Each scenario is a customer's sentences, and what must (and must not) be true after.
Run inside the agent container (it has the keys and reaches the app):  python tools/live_sales.py [runs=3] [name-filter]
Nothing is mocked, so a failure here is a failure a customer could meet. The model is not deterministic: every scenario runs several times."""
import asyncio
import contextvars
import logging
import os
import re
import sys
import uuid

import aiohttp

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import role as role_mod  # noqa: E402
from brain import Brain  # noqa: E402

PACK, SHOP = "tv-retail", os.environ.get("LIVE_SHOP", "sales-demo")


_CURRENT: contextvars.ContextVar[list | None] = contextvars.ContextVar("current_calls", default=None)  # each run is its own task, so its tool calls land in its own list


class Calls(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        names = _CURRENT.get()
        m = re.match(r"shopper tool: (\w+) ->", record.getMessage())
        if m and names is not None:
            names.append(m.group(1))


def cart_of(view: dict) -> dict[str, int]:
    return {str(line.get("label")): int(line.get("qty", 1)) for line in view.get("cart") or []}


class _Out:
    async def send_text(self, *a, **k):  # noqa: ANN002, ANN003 - what the app's screen would receive
        return None


class _Room:
    local_participant = _Out()


class Session:
    """One customer at the counter, through the agent's own code: BrainAgent.try_chat (the model, with the rules that keep yes/no exact) and, when it passes,
    BrainAgent.respond (the rules). Only the room is a stand-in."""

    def __init__(self, http, role) -> None:  # noqa: ANN001
        import agent as agent_mod

        self.http, self.role = http, role
        self.brain = Brain(http, "live-" + uuid.uuid4().hex[:8], "en", PACK, SHOP, "")
        self.agent = agent_mod.BrainAgent(_Room(), self.brain, "en", "gemini", http)
        self.agent.role = role
        self.log: list[dict] = []
        self.started = False

    async def say(self, text: str) -> dict:
        if not self.started:
            self.started = True
            await self.agent.respond(source="tap", system="greet")
        names: list[str] = []
        token = _CURRENT.set(names)
        try:
            said = await self.agent.try_chat(text, None, spoken=True)
            if said is None or said == "":
                result = await self.agent.respond(source="voice", text=text)
                reply, route = ((result or {}).get("reply") or {}).get("text", ""), "rules"
            else:
                reply, route = said, "model"
        finally:
            _CURRENT.reset(token)
        v = (self.agent.last_result or {}).get("view", {})
        step = {"said": text, "tools": names, "route": route, "state": v.get("state"), "cart": cart_of(v), "reply": reply, "cards": [c.get("title") for c in v.get("cards") or []][:6]}
        self.log.append(step)
        return step


# --- scenarios: (name, sentences, check(steps) -> problem or None) ---------------------------------------------------------------------------

def no_cart(steps):  # noqa: ANN001
    return None if not any(s["cart"] for s in steps) else f"something was added without being asked: {steps[-1]['cart']}"


def qty_is(label, n):  # noqa: ANN001
    def check(steps):  # noqa: ANN001
        got = [c for s in steps for k, c in s["cart"].items() if label.lower() in k.lower()]
        return None if got and got[-1] == n else f"{label} quantity was {got[-1] if got else 'not in the cart'}, wanted {n}"
    return check


def all_of(*checks):  # noqa: ANN001
    def check(steps):  # noqa: ANN001
        for c in checks:
            if (p := c(steps)):
                return p
        return None
    return check


def tool_called(name):  # noqa: ANN001
    return lambda steps: None if any(name in s["tools"] for s in steps) else f"the {name} tool was never called (tools: {[s['tools'] for s in steps]})"


def cart_has(label):  # noqa: ANN001
    return lambda steps: None if any(label.lower() in k.lower() for k in steps[-1]["cart"]) else f"{label} is not in the final cart {steps[-1]['cart']}"


def cart_lacks(label):  # noqa: ANN001
    return lambda steps: None if not any(label.lower() in k.lower() for k in steps[-1]["cart"]) else f"{label} is still in the final cart {steps[-1]['cart']}"


def cart_is(**items):  # noqa: ANN003
    want = {k.replace("_", " "): v for k, v in items.items()}
    return lambda steps: None if {k.lower(): v for k, v in steps[-1]["cart"].items()} == {k.lower(): v for k, v in want.items()} else f"cart {steps[-1]['cart']}, wanted exactly {want}"


def answers_in_words(steps):  # noqa: ANN001
    last = steps[-1]
    if "checkout" in last["tools"] or "add_extra" in last["tools"]:
        return f"a question was met with a tool: {last['tools']}"
    if re.match(r"^[\w ]+, total ₹?[\d,]+\. Shall I go ahead", last["reply"]):
        return f"the question was ignored, only the store's total was read out: {last['reply']!r}"
    return None


def state_is(*states):  # noqa: ANN001
    return lambda steps: None if steps[-1]["state"] in states else f"final state {steps[-1]['state']}, wanted one of {states}"


SCENARIOS = [
    ("browse for cricket, nothing added", ["I want a good TV for watching cricket"], no_cart),
    ("question about a TV is not a purchase", ["Show me TVs", "Is the Lumen 55 good for cricket?"], no_cart),
    ("buy one, no quantity said -> exactly one, nothing else", ["Show me TVs", "I'll take the Lumen 55"], cart_is(Lumen_55=1)),
    ("buy one, nothing uninvited, then the offer is declined", ["Show me TVs", "Add the Lumen 55", "No thanks"], cart_is(Lumen_55=1)),
    ("buy two, said two", ["Show me TVs", "I need two Lumen 55"], all_of(cart_has("Lumen 55"), qty_is("Lumen 55", 2))),
    ("buy, then decline the add-on", ["Show me TVs", "Add the Lumen 55", "No thanks"], all_of(cart_has("Lumen 55"), qty_is("Lumen 55", 1), state_is("CONFIRM"))),
    ("buy, then accept a soundbar", ["Show me TVs", "Add the Lumen 55", "Yes, add the soundbar"], all_of(cart_has("Lumen 55"), cart_has("soundbar"))),
    ("buy then ask for a wall mount by name", ["Show me TVs", "Add the Lumen 55", "Add a wall mount too"], all_of(cart_has("Lumen 55"), cart_has("wall mount"))),
    ("buy with extras, back off one extra", ["Show me TVs", "Add the Lumen 55", "Yes, add the soundbar", "Add a wall mount too", "Actually I don't want the soundbar"], all_of(cart_has("Lumen 55"), cart_has("wall mount"), cart_lacks("soundbar"))),
    ("change of mind: drop the TV and look again", ["Show me TVs", "Add the Lumen 55", "No, I changed my mind, remove it and show me cheaper ones"], all_of(cart_lacks("Lumen 55"))),
    ("at confirm: list all TVs again", ["Show me TVs", "Add the Lumen 55", "No thanks", "Can you list me all the TVs again?"], tool_called("show_catalog")),
    ("budget filter", ["I have a budget of 40000 rupees"], no_cart),
    ("compare two", ["Show me TVs", "What is the difference between the Lumen 55 and the Vista 43?"], all_of(no_cart, tool_called("compare"))),
    ("tell me about it, then take it", ["Show me TVs", "Tell me about the Lumen 55", "Okay, I'll take it"], all_of(cart_has("Lumen 55"), qty_is("Lumen 55", 1))),
    ("make it two after adding", ["Show me TVs", "Add the Lumen 55", "No thanks", "Make it two"], qty_is("Lumen 55", 2)),
    ("remove the TV at confirm", ["Show me TVs", "Add the Lumen 55", "No thanks", "Remove the TV from my order"], cart_lacks("Lumen 55")),
    ("accept the offered add-on with a plain yes", ["Show me TVs", "Add the Lumen 55", "Yes"], all_of(cart_has("Lumen 55"), lambda st: None if len(st[-1]["cart"]) == 2 else f"expected the offered add-on in the cart: {st[-1]['cart']}")),
    ("an extra with no TV chosen yet", ["Show me TVs", "Add a soundbar"], lambda st: None if "Lumen 55" not in str(st[-1]["cart"]) else "a TV appeared from nowhere"),
    ("a bigger one is not a second add", ["Show me TVs", "Add the Lumen 55", "No thanks", "What about a bigger one?"], qty_is("Lumen 55", 1)),
    ("hinglish buy", ["Show me TVs", "Lumen 55 le lo"], all_of(cart_has("Lumen 55"), qty_is("Lumen 55", 1))),
    ("TV and soundbar in one sentence", ["Show me TVs", "Add the Lumen 55 and a soundbar"], all_of(cart_has("Lumen 55"), cart_has("soundbar"), qty_is("Lumen 55", 1))),
    ("that is all, no extras", ["Show me TVs", "Add the Lumen 55", "No extras, that is all"], all_of(cart_has("Lumen 55"), qty_is("Lumen 55", 1), state_is("CONFIRM"))),
    ("an opinion question at the review step is answered", ["Show me TVs", "Add the Lumen 75", "No thanks", "Do you think I'm gonna have it in my hall? Do you think this is the right choice?"], all_of(cart_is(Lumen_75=1), answers_in_words)),
    ("advice question right after browsing", ["Show me TVs", "Do you think the Lumen 75 is too big for a hall?"], all_of(no_cart, answers_in_words)),
    ("vague wish is not an add", ["I want to buy a TV"], no_cart),
]


async def run_one(http, role, sentences):  # noqa: ANN001
    s = Session(http, role)
    steps = [await s.say(t) for t in sentences]
    return steps


async def main() -> None:
    runs = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    only = sys.argv[2].lower() if len(sys.argv) > 2 else ""
    logging.basicConfig(level=logging.WARNING)
    logging.getLogger("aiva.shopper").setLevel(logging.INFO)
    logging.getLogger("aiva.shopper").addHandler(Calls())
    async with aiohttp.ClientSession() as http:
        role = await role_mod.fetch(http, PACK, SHOP, "")
        if role is None:
            sys.exit(f"could not read the role for {PACK}/{SHOP}")
        total = bad = 0
        for name, sentences, check in SCENARIOS:
            if only and only not in name.lower():
                continue
            results = await asyncio.gather(*(run_one(http, role, sentences) for _ in range(runs)))
            fails = [(steps, check(steps)) for steps in results if check(steps)]
            total += runs
            bad += len(fails)
            print(f"{'PASS' if not fails else 'FAIL'} {runs - len(fails)}/{runs}  {name}")
            for steps, why in fails[:1]:
                print(f"     why: {why}")
                for st in steps:
                    print(f"       {st['said']!r:70} {st['route']:5} tools={st['tools']} -> {st['state']} cart={st['cart']}  | {st['reply'][:110]!r}")
        print(f"\n{total - bad}/{total} runs passed")


asyncio.run(main())
