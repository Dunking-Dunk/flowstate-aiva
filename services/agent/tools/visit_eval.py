"""Does the assistant keep a whole visit in mind? Plays two scripted visits against the real store and the real model, with two people in each, and prints
what was said, what was remembered and what the model was given. Costs a few model calls. From the repository root, with the app running:

    docker compose --profile voice run --rm --no-deps -v ./services/agent:/app --entrypoint python agent tools/visit_eval.py [home-appliances|chennai-metro]

The store behind ENGINE_URL decides which products can be added to an order: for the showroom visit it must be running the home-appliances pack.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("DEEPGRAM_API_KEY", "not-used")

import aiohttp  # noqa: E402

import agent as agent_mod  # noqa: E402
import role as role_mod  # noqa: E402
from brain import Brain  # noqa: E402

A, B = "A (ordering)", "B (with them)"
VISITS = {
    "home-appliances": [
        (A, "we are five people at home and I need a mixer grinder"),
        (B, "please nothing noisy, our baby sleeps in the next room"),
        (A, "what are my choices under five thousand"),
        (A, "which one would you pick for us"),
        (A, "okay I will take that one"),
        (A, "no thanks"),
        (B, "what did I say I was worried about"),
        (A, "and how many of us did I say there are"),
    ],
    "home-appliances-order": [
        (A, "show me your mixer grinders"),
        (A, "what is special about the Orbit 1000, and who is it good for?"),
        (A, "I will take the Zest 750"),
        (A, "no thanks"),
        (A, "I also want a fridge, show me"),
        (A, "add the cheapest one"),
        (A, "make that two"),
        (A, "actually remove the mixer grinder"),
        (A, "that's all"),
    ],
    "chennai-metro": [
        (A, "two tickets to Guindy"),
        (B, "my mother cannot climb stairs"),
        (B, "which gate should we use then"),
        (A, "how many tickets did I ask for"),
    ],
}


class Room:
    class local_participant:  # noqa: N801
        @staticmethod
        async def send_text(text, topic):  # noqa: ANN001
            return None


async def play(http: aiohttp.ClientSession, pack: str) -> None:
    print(f"\n=== {pack}")
    script, pack = VISITS[pack], pack.removesuffix("-order")
    brain = Brain(http, f"visit_eval_{uuid.uuid4().hex[:8]}", "en", pack)
    a = agent_mod.BrainAgent(Room(), brain, "en", "gemini", http)
    a.role = await role_mod.fetch(http, pack, "")
    await a.respond(source="tap", system="greet")
    for who, said in script:
        a.speaking_now = who
        reply = await a.try_chat(said, None)
        if reply is None:
            result = await a.respond(source="voice", text=said)
            reply = (result or {}).get("reply", {}).get("text", "(no answer)")
        view = (a.last_result or {}).get("view", {})
        cart = ", ".join(str(line.get("label")) for line in view.get("cart", []))
        print(f"{who:15} {said}\n{'':15} -> {reply}   [{view.get('state')}{' | ' + cart if cart else ''}]")
        await asyncio.gather(*a.note_tasks)
    print("memory:", json.dumps({k: v for k, v in a.visit.for_model(A).items() if k != "earlier"}, ensure_ascii=False))


async def main() -> None:
    if os.environ.get("AIVA_EVAL_LOG"):
        import logging

        logging.basicConfig(level=logging.INFO, format="      log %(name)s: %(message)s")
    async with aiohttp.ClientSession() as http:
        for pack in sys.argv[1:] or list(VISITS):
            await play(http, pack)


if __name__ == "__main__":
    asyncio.run(main())
