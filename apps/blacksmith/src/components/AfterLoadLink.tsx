"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

type Props = Omit<React.ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string };

interface NetworkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

/** Skip speculative prefetches when the user or connection signals constrained data. */
function isDataConstrained(): boolean {
  const conn = (navigator as Navigator & { connection?: NetworkInfo }).connection;
  return Boolean(
    conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g",
  );
}

/**
 * A nav Link that never prefetches automatically on viewport entry — on
 * limited connections, automatically downloading all ~13 top-level sections'
 * JS chunks and RSC payloads wastes significant bandwidth. Instead it
 * prefetches only on explicit hover, touch or focus intent (unless Save-Data
 * or a 2G connection is active).
 */
export default function AfterLoadLink({
  href,
  onMouseEnter,
  onTouchStart,
  onFocus,
  ...props
}: Props) {
  const router = useRouter();
  const intent = () => {
    if (!isDataConstrained()) router.prefetch(href);
  };
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onMouseEnter={(event: React.MouseEvent<HTMLAnchorElement>) => {
        onMouseEnter?.(event);
        intent();
      }}
      onTouchStart={(event: React.TouchEvent<HTMLAnchorElement>) => {
        onTouchStart?.(event);
        intent();
      }}
      onFocus={(event: React.FocusEvent<HTMLAnchorElement>) => {
        onFocus?.(event);
        intent();
      }}
    />
  );
}
