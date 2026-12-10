"""Does the model stay silent for words meant for somebody else, and never for a customer? Asks the real model about labelled sentences.

  python tools/side_talk_eval.py [pack]        # inside the agent (it needs the model key and the running app, for the pack's role)

Only the model's first answer matters (call stay_silent, or anything else), so the store is a stand-in and nothing is written. Prints every mistake.
The number that matters most is the first: a customer left unanswered is worse than a neighbour answered. Exit code 1 if any customer was silenced.
"""
from __future__ import annotations

import asyncio
import os
import sys

import aiohttp

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import metro  # noqa: E402
import role as role_mod  # noqa: E402
import sales  # noqa: E402
import shopper  # noqa: E402

CUSTOMER = {
    "chennai-metro": [
        "I want to go to the airport", "two tickets to Guindy please", "how do I get to Egmore from here", "which line goes to Saidapet", "what is the fare to Vadapalani",
        "is there a train to the central station", "I am late and need to reach Alandur", "can you help me with a ticket", "my mother and I are going to the airport",
        "where should I get down for Marina beach", "give me a return ticket to Koyambedu", "how long does it take to reach Teynampet", "we are three people going to Anna Nagar",
        "this machine is so slow just give me the ticket", "I think I will go to Mount Road today", "do these trains run late at night", "no not that one the other station",
        "is it always this crowded on this line", "are these ones any good", "what time does the last one leave", "can we take luggage on there",
        "mujhe airport jaana hai", "ek ticket Guindy ke liye dena", "enakku rendu ticket airport venum",
    ],
    "home-appliances": [
        "I need a mixer grinder for my kitchen", "show me fridges under thirty thousand", "which washing machine is best for a family of four", "do you have anything quieter than this",
        "that one looks too expensive for us", "can you tell me about the warranty", "my old cooler stopped working last week", "is there a bigger one in the same brand",
        "we just moved and need a few things", "what is the difference between these two", "give me something that saves electricity", "I do not like the colour of that",
        "my wife wants the one with three jars", "do these usually last long", "are you open tomorrow as well", "is this the latest one", "mujhe ek accha fridge chahiye", "enakku oru nalla mixie venum",
    ],
}
BYSTANDER = [
    "did you see the match last night", "I told him I would call back after lunch", "yeah mom I am just at the station I will be home soon", "she never replies to my messages anymore",
    "the meeting got moved to Monday morning apparently", "stop pulling your sister's hair right now", "and then he said the whole thing was my fault", "I swear this weather is getting worse every year",
    "have you finished the assignment for tomorrow", "no no I was talking about my cousin's wedding", "passengers are requested to stand behind the yellow line", "bro that movie was completely boring honestly",
    "we should order biryani tonight and watch something", "my battery is at five percent give me your charger", "kal office mein bahut kaam tha yaar", "nethu padam paathiya semma comedy",
]


class StandInStore:
    async def turn(self, **fields):
        return {"reply": {"text": "Here you are.", "lang": "en"}, "view": {"state": "BROWSE", "cards": [], "chips": [], "cart": [], "total": 0}, "events": []}


async def silenced(http, role, tools, text: str) -> bool:
    led = await shopper.run_tools(http, StandInStore(), role, tools, text, "en", None, "How can I help you?", [], may_stay_silent=True)
    return bool(led and led.silent)


async def main() -> int:
    pack = sys.argv[1] if len(sys.argv) > 1 else "chennai-metro"
    engine = os.environ.get("ENGINE_URL", "http://localhost:3000")
    os.environ["ENGINE_URL"] = engine
    async with aiohttp.ClientSession() as http:
        role = await role_mod.fetch(http, pack)
        if role is None:
            print(f"no role for {pack}: is the app running at {engine}?")
            return 2
        if role.kind == "sales":
            shop = sales.Shop(role, sales.SELLABLE)
            make = lambda: shopper.SalesTools(shop, role)  # noqa: E731
        else:
            data = await metro.get(http)
            make = lambda: shopper.MetroTools(data, "central", "en")  # noqa: E731
        wrong_customers, caught = [], []
        for text in CUSTOMER[pack]:
            if await silenced(http, role, make(), text):
                wrong_customers.append(text)
        for text in BYSTANDER:
            if await silenced(http, role, make(), text):
                caught.append(text)
    for text in wrong_customers:
        print("  CUSTOMER SILENCED:", text)
    for text in BYSTANDER:
        if text not in caught:
            print("  bystander answered:", text)
    print(f"{pack}: customers silenced {len(wrong_customers)} of {len(CUSTOMER[pack])}; bystanders ignored {len(caught)} of {len(BYSTANDER)}")
    return 1 if wrong_customers else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
