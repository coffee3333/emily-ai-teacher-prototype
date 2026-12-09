// PROTOTYPE (Team 2): compact round avatar chip for Emily.

export default function ProfFace({ size = 44, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-brand-gold text-brand-green font-display font-extrabold ${className}`}
    >
      E
    </span>
  )
}
