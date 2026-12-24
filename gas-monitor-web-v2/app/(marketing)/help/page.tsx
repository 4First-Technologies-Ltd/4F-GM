import type { Metadata } from "next";
import { Suspense } from "react";
import HelpCenter from "@/components/help/HelpCenter";

export const metadata: Metadata = {
  title: "Help centre",
  description:
    "Guides for customers, vendors, business staff, riders and logistics companies using 4FG Monitor, plus an assistant that answers from them.",
};

export default function HelpPage() {
  return (
    <Suspense fallback={null}>
      <HelpCenter />
    </Suspense>
  );
}
