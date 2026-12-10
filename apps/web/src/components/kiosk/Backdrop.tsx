/**
 * The room the assistant stands in, drawn in CSS so it needs no picture file and fills any screen: a cinema
 * lobby, an electronics showroom, or a plain hall for everything else.
 *
 * Her feet are at about three quarters of a landscape screen and a third of a standing one, so the floor starts
 * above that. In landscape the cards cover the right half, so what is worth seeing is on the left.
 */
type Place = "cinema" | "showroom" | "hall";

const placeFor = (pack: string): Place => (/cinema/.test(pack) ? "cinema" : /tv|appliance/.test(pack) ? "showroom" : "hall");

const FLOOR = "absolute inset-x-0 bottom-0 overflow-hidden landscape:top-[66%] portrait:top-[26%]";
/** Lines or dots laid on the floor run back to the wall. */
const PERSPECTIVE = "absolute inset-y-0 -left-1/2 -right-1/2 origin-top [transform:perspective(420px)_rotateX(38deg)]";
/** Soft light behind her, so a dark suit stands out from any wall. */
const SPOT =
  "absolute rounded-full landscape:-left-[2%] landscape:top-[2%] landscape:h-[90%] landscape:w-[52%] portrait:left-[12%] portrait:top-0 portrait:h-[46%] portrait:w-[76%]";

export function Backdrop({ pack }: { pack: string }) {
  const place = placeFor(pack);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {place === "cinema" ? <Cinema /> : place === "showroom" ? <Showroom /> : <Hall />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- cinema

/** Where the four framed posters hang: either side of her. */
const POSTERS = [
  "landscape:left-[2.5%] landscape:top-[22%] landscape:w-[9%] portrait:left-[4%] portrait:top-[8%] portrait:w-[19%]",
  "landscape:left-[37.5%] landscape:top-[22%] landscape:w-[9%] portrait:right-[4%] portrait:top-[8%] portrait:w-[19%]",
  "landscape:left-[12.2%] landscape:top-[27%] landscape:w-[5.6%] portrait:left-[25.5%] portrait:top-[11%] portrait:w-[12%]",
  "landscape:left-[31.2%] landscape:top-[27%] landscape:w-[5.6%] portrait:right-[25.5%] portrait:top-[11%] portrait:w-[12%]",
];

/** Poster art: a night with a moon, a beach at sunset, a kite, a train's last platform. */
const ART = [
  <svg key="moon" viewBox="0 0 60 90" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="60" height="90" fill="#23265c" />
    <circle cx="38" cy="27" r="14" fill="#f6e2a8" />
    <path d="M0 66 L18 46 L32 64 L44 52 L60 68 V90 H0Z" fill="#12143a" />
    <path d="M8 78 H40" stroke="#f6e2a8" strokeWidth="3" />
  </svg>,
  <svg key="sunset" viewBox="0 0 60 90" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="60" height="90" fill="#f08a4b" />
    <circle cx="30" cy="48" r="16" fill="#ffd98a" />
    <rect y="50" width="60" height="40" fill="#7a2c58" />
    <path d="M6 60 H34 M20 68 H52 M10 76 H30" stroke="#ffd98a" strokeWidth="2.5" />
  </svg>,
  <svg key="kite" viewBox="0 0 60 90" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="60" height="90" fill="#1f8a8a" />
    <path d="M34 14 L50 32 L34 54 L18 32Z" fill="#ffe27a" />
    <path d="M34 14 V54 M18 32 H50" stroke="#1f8a8a" strokeWidth="1.5" />
    <path d="M34 54 C24 66 42 70 28 82" fill="none" stroke="#fff" strokeWidth="2" />
  </svg>,
  <svg key="platform" viewBox="0 0 60 90" preserveAspectRatio="xMidYMid slice" className="h-full w-full">
    <rect width="60" height="90" fill="#3d4663" />
    <rect y="12" width="60" height="26" fill="#f2b8a2" />
    <path d="M27 38 L4 90 M33 38 L56 90" stroke="#fff" strokeWidth="2.5" />
    <path d="M25 46 H35 M21 56 H39 M16 68 H44 M10 80 H50" stroke="#c9cfe0" strokeWidth="2" />
  </svg>,
];

function Cinema() {
  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-[#3b1235] via-[#7d2c48] to-[#b45a52]" />
      <div className={`${SPOT} bg-[radial-gradient(closest-side,rgba(255,238,210,0.95),rgba(255,214,170,0.45)_55%,transparent)]`} />

      {/* a run of marquee bulbs */}
      <div className="absolute inset-x-0 top-0 h-4 bg-[#2a0b24] bg-[radial-gradient(circle,#ffe6a3_0_3px,rgba(255,214,120,0.45)_4px,transparent_8px)] bg-[length:36px_16px]" />

      {POSTERS.map((spot, i) => (
        <div key={i} className={`absolute aspect-[2/3] rounded-lg border-[3px] border-[#e9c46a] bg-[#2a0b24] p-1 shadow-[0_0_28px_rgba(255,205,120,0.55),0_14px_24px_rgba(0,0,0,0.35)] ${spot}`}>
          <div className="h-full w-full overflow-hidden rounded">{ART[i]}</div>
        </div>
      ))}

      {/* red carpet */}
      <div className={`${FLOOR} border-t-4 border-[#e9c46a]/70`}>
        <div className="absolute inset-0 bg-gradient-to-b from-[#8d2438] to-[#4a0f1f]" />
        <div className={`${PERSPECTIVE} bg-[radial-gradient(circle,rgba(233,196,106,0.35)_0_3px,transparent_4px)] bg-[length:56px_56px]`} />
        <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/30 to-transparent" />
      </div>

      {/* curtains at the sides */}
      {["left-0", "right-0 -scale-x-100"].map((side) => (
        <div
          key={side}
          className={`absolute inset-y-0 w-[3.5%] rounded-br-[80px] bg-[repeating-linear-gradient(90deg,#5c0c1f_0,#a3213a_12px,#5c0c1f_24px)] shadow-[6px_0_20px_rgba(0,0,0,0.35)] ${side}`}
        />
      ))}
    </>
  );
}

// -------------------------------------------------------------------------------------------- showroom

/** The sets on the wall: two high, either side of her. */
const SETS = [
  "landscape:left-[2%] landscape:top-[19%] landscape:w-[14%] portrait:left-[3%] portrait:top-[7%] portrait:w-[25%]",
  "landscape:left-[33%] landscape:top-[19%] landscape:w-[14%] portrait:right-[3%] portrait:top-[7%] portrait:w-[25%]",
  "landscape:left-[2%] landscape:top-[40%] landscape:w-[14%] portrait:left-[3%] portrait:top-[16.8%] portrait:w-[25%]",
  "landscape:left-[33%] landscape:top-[40%] landscape:w-[14%] portrait:right-[3%] portrait:top-[16.8%] portrait:w-[25%]",
];

/** What each one is playing. */
const PICTURES = [
  "bg-[radial-gradient(circle_at_70%_30%,#ffd66b,transparent_45%),linear-gradient(135deg,#1d4ed8,#7c3aed)]",
  "bg-[radial-gradient(circle_at_30%_70%,#a7f3d0,transparent_50%),linear-gradient(160deg,#0f766e,#164e63)]",
  "bg-[radial-gradient(circle_at_60%_80%,#fde68a,transparent_45%),linear-gradient(200deg,#7c2d12,#f97316)]",
  "bg-[radial-gradient(circle_at_25%_25%,#f9a8d4,transparent_45%),linear-gradient(120deg,#312e81,#0ea5e9)]",
];

function Showroom() {
  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-[#cfd8e6] via-[#e8edf5] to-[#dfe5ee]" />
      {/* wall panels */}
      <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_158px,rgba(71,85,105,0.12)_158px_160px)]" />
      {/* a light strip along the ceiling */}
      <div className="absolute inset-x-[6%] top-0 h-2 rounded-b-full bg-white shadow-[0_0_36px_14px_rgba(255,255,255,0.9)]" />
      <div className={`${SPOT} bg-[radial-gradient(closest-side,rgba(255,255,255,1),rgba(255,255,255,0.55)_55%,transparent)]`} />

      {SETS.map((spot, i) => (
        <div key={i} className={`absolute aspect-video rounded-md border-[5px] border-[#111827] bg-[#111827] shadow-[0_16px_28px_-8px_rgba(15,23,42,0.55)] ${spot}`}>
          <div className={`h-full w-full overflow-hidden ${PICTURES[i]}`}>
            <div className="h-full w-full bg-[linear-gradient(115deg,rgba(255,255,255,0.28),transparent_42%)]" />
          </div>
          <span className="absolute -bottom-4 left-1/2 h-2 w-10 -translate-x-1/2 rounded-full bg-blue-500/50 blur-[3px]" />
        </div>
      ))}

      {/* polished tiles */}
      <div className={`${FLOOR} border-t-[6px] border-[#475569]/60`}>
        <div className="absolute inset-0 bg-gradient-to-b from-[#b8c2d2] via-[#d3dae6] to-[#aab4c6]" />
        <div className={`${PERSPECTIVE} bg-[linear-gradient(rgba(255,255,255,0.75)_2px,transparent_2px),linear-gradient(90deg,rgba(255,255,255,0.75)_2px,transparent_2px)] bg-[length:96px_96px]`} />
        <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-white/70 to-transparent" />
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ hall

function Hall() {
  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-[#b9caf2] via-[#dbe4fa] to-[#efeaf0]" />

      {/* tall windows, a little out of focus, with the city's evening in them */}
      <div className="absolute inset-x-0 flex justify-center gap-[4%] landscape:bottom-[34%] landscape:top-[9%] portrait:bottom-[74%] portrait:top-[7%]">
        {[
          [34, 58, 42],
          [52, 30, 64],
          [28, 70, 38],
          [60, 40, 52],
        ].map((towers, i) => (
          <div key={i} className="relative w-[17%] overflow-hidden rounded-t-full border-[10px] border-b-0 border-white/70 bg-gradient-to-b from-[#8fbdf5] via-[#cfe4ff] to-[#ffdfc2] blur-[2px]">
            <div className="absolute inset-x-0 bottom-0 flex h-2/5 items-end gap-[6%] px-[8%]">
              {towers.map((height, k) => (
                <span key={k} className="flex-1 rounded-t-md bg-[#7d93c4]/45" style={{ height: `${height}%` }} />
              ))}
            </div>
            <span className="absolute inset-y-0 left-1/2 w-[6px] -translate-x-1/2 bg-white/60" />
          </div>
        ))}
      </div>

      {/* wooden floor */}
      <div className={`${FLOOR} border-t-4 border-white/50`}>
        <div className="absolute inset-0 bg-gradient-to-b from-[#e3cdb4] via-[#cfae8d] to-[#ad8b6c]" />
        <div className={`${PERSPECTIVE} bg-[repeating-linear-gradient(90deg,transparent_0_70px,rgba(92,60,34,0.16)_70px_72px)]`} />
        <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-white/50 to-transparent" />
      </div>

      <div className={`${SPOT} bg-[radial-gradient(closest-side,rgba(255,255,255,0.9),rgba(255,255,255,0.35)_55%,transparent)]`} />
    </>
  );
}
