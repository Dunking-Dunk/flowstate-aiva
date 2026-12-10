/**
 * The room the assistant stands in: a showroom drawn in CSS, so it needs no picture file and fills any screen.
 * The floor starts above where her feet are (lower on a landscape screen, higher on a standing one), and a soft
 * light sits behind her: on the left in landscape, in the middle on a standing screen.
 */
export function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-[#b9caf2] via-[#dbe4fa] to-[#efeaf0]" />

      {/* tall windows, a little out of focus, with the city's evening in them */}
      <div className="absolute inset-x-0 flex justify-center gap-[4%] landscape:bottom-[34%] landscape:top-[9%] portrait:bottom-[68%] portrait:top-[7%]">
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

      {/* hanging lamps */}
      {["12%", "38%", "63%", "88%"].map((left) => (
        <div key={left} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left }}>
          <span className="w-px bg-slate-500/40 landscape:h-10 portrait:h-20" />
          <span className="h-3 w-12 rounded-t-full bg-slate-700/60" />
          <span className="-mt-1 h-24 w-40 rounded-full bg-[radial-gradient(closest-side,rgba(255,226,176,0.85),transparent)]" />
        </div>
      ))}

      {/* wooden floor, running back to the wall */}
      <div className="absolute inset-x-0 bottom-0 overflow-hidden border-t-4 border-white/50 landscape:top-[66%] portrait:top-[32%]">
        <div className="absolute inset-0 bg-gradient-to-b from-[#e3cdb4] via-[#cfae8d] to-[#ad8b6c]" />
        <div className="absolute inset-y-0 -left-1/2 -right-1/2 origin-top bg-[repeating-linear-gradient(90deg,transparent_0_70px,rgba(92,60,34,0.16)_70px_72px)] [transform:perspective(420px)_rotateX(38deg)]" />
        <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-white/50 to-transparent" />
      </div>

      <div className="absolute rounded-full bg-[radial-gradient(closest-side,rgba(255,255,255,0.9),rgba(255,255,255,0.35)_55%,transparent)] landscape:-left-[4%] landscape:top-0 landscape:h-[92%] landscape:w-[56%] portrait:-top-[2%] portrait:left-[5%] portrait:h-[52%] portrait:w-[90%]" />
    </div>
  );
}
