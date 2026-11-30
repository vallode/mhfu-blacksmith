import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import ComradesClient from "./ComradesClient";

export const metadata: Metadata = pageMetadata({
  title: "Felyne Comrades",
  description:
    "The Monster Hunter Freedom Unite Felyne Comrades (Palicos): every Comrade Skill with its cost and how it unlocks, levels, training outcomes and temperaments.",
  path: "/kitchen/comrades/",
});

export default function ComradesPage() {
  return <ComradesClient />;
}
