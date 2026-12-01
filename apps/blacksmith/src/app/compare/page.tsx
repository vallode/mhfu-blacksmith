import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import CompareClient from "./CompareClient";

export const metadata: Metadata = pageMetadata({
  title: "Compare Weapons",
  description:
    "Compare up to four Monster Hunter Freedom Unite weapons side by side: attack, effective raw, element, affinity, sharpness and slots, each against the one you pick as the baseline.",
  path: "/compare/",
});

export default function ComparePage() {
  return <CompareClient />;
}
