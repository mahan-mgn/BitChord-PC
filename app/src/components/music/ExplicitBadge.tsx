/**
 * The boxed "E" (report §2), 4px after the title. Drawn as one shape with the
 * letter cut out of it, so the E sits exactly in the middle at any size and
 * shows whatever is behind it (a tinted page, the full-screen mesh).
 */
export function ExplicitBadge({ size = 12 }: { size?: number }) {
  return (
    <svg
      className="ms-1 inline-block shrink-0 align-[-1px] text-secondary"
      width={size}
      height={size}
      viewBox="0 0 12 12"
      role="img"
      aria-label="Explicit"
    >
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M2.5 0h7A2.5 2.5 0 0 1 12 2.5v7A2.5 2.5 0 0 1 9.5 12h-7A2.5 2.5 0 0 1 0 9.5v-7A2.5 2.5 0 0 1 2.5 0ZM3.9 3v6h4.2V7.75H5.35v-1.15H7.8V5.4H5.35V4.25H8.1V3Z"
      />
    </svg>
  );
}

/** Compact pill marking a 30-second snipped SoundCloud preview track. */
export function PreviewBadge() {
  return (
    <span
      className="ms-1.5 inline-flex shrink-0 items-center rounded-[4px] bg-[#ff5500]/15 px-1.5 py-[1px] type-[600_10px/13px] tracking-wide text-[#ff5500] uppercase"
      title="30-second SoundCloud Go+ preview"
    >
      Preview 30s
    </span>
  );
}
