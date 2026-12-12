/** The AIVA logo: an A with a voice where its crossbar would be, and the name in the same strokes. Drawn here so it needs no file and takes any size. */

/** The app mark. Give it its size with the class name. */
export function AivaMark({ className = "" }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-[24%] bg-gradient-to-br from-[#2F7BFF] to-[#6A45F0] ${className}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 78 L50 22 L78 78" strokeWidth="11" />
        <path d="M41.5 62 V68 M50 55 V75 M58.5 62 V68" strokeWidth="5.5" />
      </svg>
    </span>
  );
}

/** The name. Takes the colour of the text around it; give it its height with the class name. */
export function AivaWordmark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="-11 -11 358 122" role="img" aria-label="AIVA" className={`w-auto ${className}`} fill="none" stroke="currentColor" strokeWidth="21" strokeLinecap="round" strokeLinejoin="round">
      <path d="M0 100 L36 0 L72 100 M112 0 V100 M152 0 L188 100 L224 0 M264 100 L300 0 L336 100" />
    </svg>
  );
}
