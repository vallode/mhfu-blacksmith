import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import KitchenClient from "./KitchenClient";

export const metadata: Metadata = pageMetadata({
  title: "Felyne Kitchen",
  description:
    "Every Monster Hunter Freedom Unite Felyne Kitchen meal: the ingredients for each number of chefs and the buffs each pair makes.",
  path: "/kitchen/",
});

export default function KitchenPage() {
  return <KitchenClient />;
}
