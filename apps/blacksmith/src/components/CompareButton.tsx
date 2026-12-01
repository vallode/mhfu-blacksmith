"use client";

/**
 * Adds the weapon to /compare/'s picks or takes it off, beside the weapon
 * page's damage and wishlist buttons: the game's stat arrows, one up and one
 * down, grey until the weapon is picked. A toast offers the comparison.
 */
import { useRouter } from "next/navigation";
import { useT } from "@/context/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { cn } from "@/lib/cn";
import { MAX_PICKS, useComparePicks } from "@/lib/compare-store";
import type { WeaponRef } from "@/lib/damage-store";
import { StatArrows } from "./DetailPanel";

export default function CompareButton({
  weapon,
  name,
  className,
}: {
  weapon: WeaponRef;
  /** The weapon's name in the site's language, for the toast. */
  name: string;
  className?: string;
}) {
  const picks = useComparePicks();
  const { toast } = useToast();
  const router = useRouter();
  const tb = useT().compare.button;
  // Nothing to show until storage has been read (not while prerendering).
  if (!picks.picks) return null;
  const picked = picks.has(weapon);
  const count = picks.picks.length;
  const label = picked ? tb.remove : tb.add;
  const view = [{ label: tb.view, onClick: () => router.push("/compare/") }];

  const onClick = () => {
    if (picked) {
      picks.remove(weapon);
      toast({ id: "compare", message: tb.removed(name), duration: 3000 });
    } else if (count >= MAX_PICKS) {
      toast({ id: "compare", message: tb.full, duration: 3000, actions: view });
    } else if (picks.add(weapon)) {
      toast({ id: "compare", message: tb.added(name), duration: 3000, actions: view });
    } else {
      toast({ id: "compare", message: tb.saveFailed });
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={picked}
      aria-label={label}
      title={label}
      className={cn(
        "flex flex-none cursor-pointer items-center px-[0.8rem] py-[0.4rem] hover:hover-glow focus-visible:hover-glow",
        className,
      )}
    >
      <span className={cn("flex items-center", !picked && "opacity-40 grayscale")}>
        <StatArrows steps={1} />
        <StatArrows steps={-1} />
      </span>
    </button>
  );
}
