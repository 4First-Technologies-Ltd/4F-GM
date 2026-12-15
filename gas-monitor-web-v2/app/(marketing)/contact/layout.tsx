import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact us",
  description:
    "Talk to the 4FG team about the Smart Gas Monitor, becoming a supplier, or support with an order.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
