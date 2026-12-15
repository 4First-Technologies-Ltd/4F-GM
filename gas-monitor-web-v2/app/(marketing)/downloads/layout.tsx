import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Download the app",
  description:
    "Get the 4FG Smart Gas Monitor app for Android and iOS to see your gas level, get low-gas alerts and order refills.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
